import type { ServerResponse } from 'node:http'

type ClientSet = Set<ServerResponse>

interface StreamConnection {
  close: () => void
  send: (event: string, data: unknown) => void
}

const KEEPALIVE_INTERVAL_MS = 15_000

export class StreamBroker {
  private readonly clientsBySession = new Map<string, ClientSet>()
  private readonly keepaliveTimer: NodeJS.Timeout

  constructor() {
    this.keepaliveTimer = setInterval(() => {
      for (const clients of this.clientsBySession.values()) {
        for (const client of clients) {
          if (client.destroyed) {
            continue
          }

          client.write(': ping\n\n')
        }
      }
    }, KEEPALIVE_INTERVAL_MS)

    this.keepaliveTimer.unref()
  }

  openStream(sessionKey: string, response: ServerResponse): StreamConnection {
    response.writeHead(200, {
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
    })
    response.write('retry: 1000\n\n')

    const clients = this.clientsBySession.get(sessionKey) ?? new Set<ServerResponse>()
    clients.add(response)
    this.clientsBySession.set(sessionKey, clients)

    const close = () => {
      clients.delete(response)

      if (clients.size === 0) {
        this.clientsBySession.delete(sessionKey)
      }

      if (!response.destroyed) {
        response.end()
      }
    }

    return {
      close,
      send: (event, data) => {
        writeEvent(response, event, data)
      },
    }
  }

  publish(sessionKey: string, event: string, data: unknown): void {
    const clients = this.clientsBySession.get(sessionKey)

    if (!clients || clients.size === 0) {
      return
    }

    for (const response of clients) {
      writeEvent(response, event, data)
    }
  }

  close(): void {
    clearInterval(this.keepaliveTimer)

    for (const clients of this.clientsBySession.values()) {
      for (const response of clients) {
        if (!response.destroyed) {
          response.end()
        }
      }
    }

    this.clientsBySession.clear()
  }
}

function writeEvent(
  response: ServerResponse,
  event: string,
  data: unknown,
): void {
  if (response.destroyed) {
    return
  }

  const payload = JSON.stringify(data)
  response.write(`event: ${event}\n`)

  for (const line of payload.split('\n')) {
    response.write(`data: ${line}\n`)
  }

  response.write('\n')
}
