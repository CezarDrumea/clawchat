import WebSocket, { type RawData } from 'ws'

import { readProbeConfig } from '../config/env.js'

type LogChannel = 'transport' | 'inbound' | 'outbound' | 'probe'

function log(channel: LogChannel, message: string): void {
  console.log(`[${new Date().toISOString()}] [${channel}] ${message}`)
}

function decodeFrame(data: RawData): string {
  if (typeof data === 'string') {
    return data
  }

  if (data instanceof Buffer) {
    return data.toString('utf8')
  }

  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8')
  }

  return Buffer.from(data as ArrayBuffer).toString('utf8')
}

function describeFrame(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as {
      event?: string
      id?: string | number
      method?: string
      type?: string
    }

    if (parsed.type === 'event' && parsed.event) {
      return parsed.event
    }

    if (parsed.type === 'req' && parsed.method) {
      return `req:${parsed.method}`
    }

    if (parsed.type === 'res') {
      return `res:${parsed.id ?? 'unknown'}`
    }
  } catch {
    return 'raw'
  }

  return 'raw'
}

class GatewayProbe {
  private readonly config = readProbeConfig()
  private reconnectTimer: NodeJS.Timeout | undefined
  private socket: WebSocket | undefined
  private shuttingDown = false

  start(): void {
    log('probe', `Starting Gateway probe for ${this.config.gatewayWsUrl}`)
    this.connect()
  }

  stop(): void {
    this.shuttingDown = true

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }

    if (this.socket) {
      log('outbound', 'Closing WebSocket connection')
      this.socket.close(1000, 'probe shutdown')
    }
  }

  private connect(): void {
    if (this.shuttingDown) {
      return
    }

    log('transport', `Connecting to ${this.config.gatewayWsUrl}`)
    const socket = new WebSocket(this.config.gatewayWsUrl)
    this.socket = socket

    socket.on('open', () => {
      log('transport', 'WebSocket connection opened')
      log(
        'probe',
        'Step 1 probe is read-only. Waiting for the gateway challenge without sending a connect frame yet.',
      )
    })

    socket.on('message', (data) => {
      const raw = decodeFrame(data)
      log('inbound', `${describeFrame(raw)} ${raw}`)

      if (raw.includes('"connect.challenge"')) {
        log(
          'probe',
          'Received connect.challenge. The handshake is intentionally deferred to the next implementation step.',
        )
      }
    })

    socket.on('error', (error) => {
      log('transport', `WebSocket error: ${error.message}`)
    })

    socket.on('close', (code, reasonBuffer) => {
      const reason = reasonBuffer.toString('utf8') || 'no reason provided'
      log('transport', `WebSocket closed with code ${code}: ${reason}`)

      if (this.socket === socket) {
        this.socket = undefined
      }

      if (!this.shuttingDown) {
        this.scheduleReconnect()
      }
    })
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    log(
      'transport',
      `Reconnecting in ${this.config.probeRetryDelayMs}ms`,
    )

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.connect()
    }, this.config.probeRetryDelayMs)
  }
}

const probe = new GatewayProbe()

process.on('SIGINT', () => {
  log('probe', 'Received SIGINT')
  probe.stop()
})

process.on('SIGTERM', () => {
  log('probe', 'Received SIGTERM')
  probe.stop()
})

probe.start()
