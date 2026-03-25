import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'

import { ChatService, getErrorPayload } from '../sessions/chat-service.js'
import { StreamBroker } from '../sse/stream-broker.js'

const MAX_REQUEST_BODY_BYTES = 64 * 1024

export interface HttpServerOptions {
  chatService: ChatService
  defaultSessionKey: string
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

  try {
    if (request.method === 'GET' && url.pathname === '/healthz') {
      writeJson(response, 200, {
        ok: true,
        ...options.chatService.getSessionSnapshot(options.defaultSessionKey),
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/chat/stream') {
      const sessionKey =
        url.searchParams.get('sessionKey')?.trim() || options.defaultSessionKey
      const connection = options.streamBroker.openStream(sessionKey, response)

      connection.send('snapshot', options.chatService.getSessionSnapshot(sessionKey))

      const close = () => {
        connection.close()
      }

      request.on('close', close)
      response.on('close', close)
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
