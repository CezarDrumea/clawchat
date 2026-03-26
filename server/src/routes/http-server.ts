import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'

import { OpenClawConfigService } from '../config/openclaw-config.js'
import { ChatService, getErrorPayload } from '../sessions/chat-service.js'
import { StreamBroker } from '../sse/stream-broker.js'

const MAX_REQUEST_BODY_BYTES = 64 * 1024

export interface HttpServerOptions {
  chatService: ChatService
  defaultSessionKey: string
  openClawConfigService: OpenClawConfigService
  port: number
  streamBroker: StreamBroker
}

export interface RunningHttpServer {
  close: () => Promise<void>
  server: Server
}

export async function startHttpServer(
  options: HttpServerOptions,
): Promise<RunningHttpServer> {
  const server = createServer((request, response) => {
    void handleRequest(options, request, response)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, () => {
      server.off('error', reject)
      resolve()
    })
  })

  log('Listening on', `http://0.0.0.0:${options.port}`)

  return {
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error)
            return
          }

          resolve()
        })
      }),
    server,
  }
}

async function handleRequest(
  options: HttpServerOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  const runLogsMatch = /^\/api\/chat\/runs\/([^/]+)\/logs$/.exec(url.pathname)

  try {
    if (request.method === 'GET' && url.pathname === '/healthz') {
      writeJson(response, 200, {
        ok: true,
        ...(await options.chatService.getSessionSnapshot(options.defaultSessionKey)),
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/openclaw/config') {
      writeJson(response, 200, await options.openClawConfigService.getConfig())
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/chat/stream') {
      const sessionKey =
        url.searchParams.get('sessionKey')?.trim() || options.defaultSessionKey
      const snapshot = await options.chatService.getSessionSnapshot(sessionKey)
      const connection = options.streamBroker.openStream(sessionKey, response)

      connection.send('snapshot', snapshot)

      response.on('close', () => {
        connection.close()
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/chat/messages') {
      const body = await readJsonBody(request)
      const sessionKey =
        getString(body.sessionKey)?.trim() || options.defaultSessionKey
      const text = getString(body.text)?.trim()

      if (!text) {
        writeJson(response, 400, {
          error: {
            message: 'text is required',
          },
        })
        return
      }

      const result = await options.chatService.sendMessage({
        sessionKey,
        text,
      })

      writeJson(response, 202, result)
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/chat/abort') {
      const body = await readJsonBody(request)
      const sessionKey =
        getString(body.sessionKey)?.trim() || options.defaultSessionKey
      const result = await options.chatService.abortSession({
        sessionKey,
      })

      writeJson(response, 202, result)
      return
    }

    if (request.method === 'PUT' && url.pathname === '/api/openclaw/config') {
      const body = await readJsonBody(request)
      const result = await options.openClawConfigService.updateConfig({
        agentsWorkspace: getString(body.agentsWorkspace)?.trim(),
        controlUiAllowedOrigins: readStringList(body.controlUiAllowedOrigins),
        gatewayMode: getString(body.gatewayMode)?.trim(),
      })

      writeJson(response, 200, result)
      return
    }

    if (request.method === 'GET' && runLogsMatch) {
      const runId = decodeURIComponent(runLogsMatch[1] ?? '').trim()

      if (!runId) {
        writeJson(response, 400, {
          error: {
            message: 'runId is required',
          },
        })
        return
      }

      writeJson(
        response,
        200,
        options.chatService.getRunLogs(runId, readPositiveInt(url.searchParams.get('limit'))),
      )
      return
    }

    writeJson(response, 404, {
      error: {
        message: 'Route not found',
      },
    })
  } catch (error) {
    const payload = getErrorPayload(error)
    const statusCode = isBadRequestError(error) ? 400 : 502

    writeJson(response, statusCode, {
      error: payload,
    })
  }
}

async function readJsonBody(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let totalBytes = 0

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    totalBytes += buffer.byteLength

    if (totalBytes > MAX_REQUEST_BODY_BYTES) {
      throw new Error('Request body is too large')
    }

    chunks.push(buffer)
  }

  if (chunks.length === 0) {
    return {}
  }

  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object')
  }

  return parsed as Record<string, unknown>
}

function writeJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  if (response.headersSent) {
    response.end()
    return
  }

  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
  })
  response.end(`${JSON.stringify(payload)}\n`)
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function readPositiveInt(value: string | null): number | undefined {
  if (!value) {
    return undefined
  }

  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function readStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  const normalized = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)

  return normalized.length > 0 ? normalized : []
}

function isBadRequestError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  return (
    error.message.includes('required') ||
    error.message.includes('must be') ||
    error.message.includes('too large')
  )
}

function log(label: string, message: string): void {
  console.log(`[${new Date().toISOString()}] [server] ${label} ${message}`)
}
