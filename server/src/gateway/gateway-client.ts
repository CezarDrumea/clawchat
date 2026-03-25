import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'

import WebSocket, { type RawData } from 'ws'

import type { GatewayConfig } from '../config/env.js'
import {
  type GatewayClientState,
  type PersistedDeviceAuth,
  GatewayClientStateStore,
} from './device-identity.js'
import {
  buildSignedDeviceChallenge,
  resolveConnectAuth,
  type DeviceChallenge,
  type SignatureVersion,
} from './signature-payload.js'

type LogChannel = 'client' | 'inbound' | 'outbound' | 'transport'

interface GatewayEventFrame {
  event: string
  payload?: unknown
  type: 'event'
}

interface GatewayResponseErrorShape {
  code: string
  details?: unknown
  message: string
  retryAfterMs?: number
  retryable?: boolean
}

interface GatewayResponseFrame {
  error?: GatewayResponseErrorShape
  id: string
  ok: boolean
  payload?: unknown
  type: 'res'
}

interface HelloOkPayload {
  auth?: PersistedDeviceAuth
  server: {
    connId: string
    version: string
  }
  type: 'hello-ok'
}

interface PendingRequest {
  reject: (error: unknown) => void
  resolve: (payload: unknown) => void
  timeout: NodeJS.Timeout
}

interface PendingReadyWaiter {
  reject: (error: Error) => void
  resolve: () => void
  timeout: NodeJS.Timeout
}

interface ConnectRequestParams {
  auth: {
    deviceToken?: string
    token?: string
  }
  caps: string[]
  client: {
    deviceFamily: string
    id: string
    mode: string
    platform: string
    version: string
  }
  commands: string[]
  device: {
    id: string
    nonce: string
    publicKey: string
    signature: string
    signedAt: number
  }
  locale: string
  maxProtocol: number
  minProtocol: number
  permissions: Record<string, boolean>
  role: string
  scopes: string[]
  userAgent: string
}

export class GatewayResponseError extends Error {
  readonly code: string
  readonly details?: unknown
  readonly retryAfterMs?: number
  readonly retryable?: boolean

  constructor(error: GatewayResponseErrorShape) {
    super(error.message)
    this.code = error.code
    this.details = error.details
    this.retryAfterMs = error.retryAfterMs
    this.retryable = error.retryable
  }
}

export class GatewayClient extends EventEmitter {
  private readonly pendingRequests = new Map<string, PendingRequest>()
  private readonly readyWaiters = new Set<PendingReadyWaiter>()
  private readonly stateStore: GatewayClientStateStore
  private connected = false
  private connectInFlight = false
  private nextReconnectDelayMs: number | undefined
  private reconnectTimer: NodeJS.Timeout | undefined
  private shuttingDown = false
  private signatureVersion: SignatureVersion = 'v3'
  private socket: WebSocket | undefined
  private state!: GatewayClientState

  constructor(private readonly config: GatewayConfig) {
    super()
    this.stateStore = new GatewayClientStateStore(config.stateFilePath)
  }

  async start(): Promise<void> {
    const ensuredState = await this.stateStore.ensureState()
    this.state = ensuredState.state

    if (ensuredState.created) {
      log(
        'client',
        `Generated device identity ${this.state.device.id} at ${ensuredState.filePath}`,
      )
    } else {
      log(
        'client',
        `Loaded device identity ${this.state.device.id} from ${ensuredState.filePath}`,
      )
    }

    if (this.state.auth?.deviceToken) {
      log(
        'client',
        `Loaded persisted device token for role ${this.state.auth.role ?? 'unknown'}`,
      )
    }

    this.connect()
  }

  stop(): void {
    this.shuttingDown = true
    this.markDisconnected()

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }

    this.rejectReadyWaiters(new Error('Gateway client stopped'))
    this.rejectPendingRequests(new Error('Gateway client stopped'))

    if (this.socket && this.socket.readyState <= WebSocket.OPEN) {
      log('outbound', 'Closing WebSocket connection')
      this.socket.close(1000, 'gateway client shutdown')
    }
  }

  isConnected(): boolean {
    return this.connected
  }

  async request<T>(method: string, params: unknown): Promise<T> {
    await this.waitUntilConnected()
    const payload = await this.sendRequest(method, params)
    return payload as T
  }

  private connect(): void {
    if (this.shuttingDown) {
      return
    }

    log('transport', `Connecting to ${this.config.gatewayWsUrl}`)
    this.emit('gateway:connecting')
    const socket = new WebSocket(this.config.gatewayWsUrl)
    this.socket = socket
    this.connectInFlight = false

    socket.on('open', () => {
      log('transport', 'WebSocket connection opened')
      log('client', 'Waiting for connect.challenge before sending connect')
    })

    socket.on('message', (data) => {
      void this.handleMessage(data)
    })

    socket.on('error', (error) => {
      log('transport', `WebSocket error: ${error.message}`)
    })

    socket.on('close', (code, reasonBuffer) => {
      const reason = reasonBuffer.toString('utf8') || 'no reason provided'
      log('transport', `WebSocket closed with code ${code}: ${reason}`)

      this.rejectPendingRequests(
        new Error(`WebSocket closed with code ${code}: ${reason}`),
      )
      this.markDisconnected()

      if (this.socket === socket) {
        this.socket = undefined
      }

      this.connectInFlight = false

      if (code === 1008 && reason.toLowerCase().includes('pairing required')) {
        log(
          'client',
          'Pairing required. Approve the pending device with `docker compose exec openclaw-gateway node dist/index.js devices list --json` and `docker compose exec openclaw-gateway node dist/index.js devices approve <requestId>`.',
        )
      }

      if (!this.shuttingDown) {
        this.scheduleReconnect(this.nextReconnectDelayMs)
      }

      this.nextReconnectDelayMs = undefined
    })
  }

  private async handleMessage(data: RawData): Promise<void> {
    const raw = decodeFrame(data)
    let frame: GatewayEventFrame | GatewayResponseFrame

    try {
      frame = JSON.parse(raw) as GatewayEventFrame | GatewayResponseFrame
    } catch (error) {
      log(
        'inbound',
        `Received non-JSON frame: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return
    }

    if (frame.type === 'event') {
      await this.handleEvent(frame)
      return
    }

    this.handleResponse(frame)
  }

  private async handleEvent(frame: GatewayEventFrame): Promise<void> {
    if (frame.event === 'connect.challenge') {
      log('inbound', `connect.challenge ${JSON.stringify(frame.payload)}`)

      if (this.connectInFlight) {
        log('client', 'Ignoring duplicate connect.challenge while handshake is in flight')
        return
      }

      if (!isDeviceChallenge(frame.payload)) {
        log('client', 'connect.challenge payload is invalid; waiting for reconnect')
        this.closeSocket(1002, 'invalid connect.challenge payload')
        return
      }

      this.connectInFlight = true

      try {
        await this.completeHandshake(frame.payload)
      } catch (error) {
        this.handleHandshakeFailure(error)
      } finally {
        this.connectInFlight = false
      }

      return
    }

    if (frame.event !== 'tick' && frame.event !== 'heartbeat') {
      log('inbound', `event:${frame.event}`)
    }

    this.emit('gateway:event', frame)
    this.emit(`gateway:event:${frame.event}`, frame.payload)
  }

  private handleResponse(frame: GatewayResponseFrame): void {
    const pending = this.pendingRequests.get(frame.id)

    if (!pending) {
      log('inbound', `Ignoring unsolicited response for ${frame.id}`)
      return
    }

    this.pendingRequests.delete(frame.id)
    clearTimeout(pending.timeout)

    if (frame.ok) {
      pending.resolve(frame.payload)
      return
    }

    pending.reject(
      new GatewayResponseError(
        frame.error ?? {
          code: 'UNKNOWN',
          message: 'Gateway request failed without an error payload',
        },
      ),
    )
  }

  private async completeHandshake(challenge: DeviceChallenge): Promise<void> {
    const signatureVersion = this.signatureVersion
    const connectParams = this.buildConnectParams(challenge, this.signatureVersion)
    log(
      'outbound',
      `Sending connect request with ${signatureVersion} device signature for ${this.state.device.id}`,
    )

    const payload = await this.sendRequest('connect', connectParams)

    if (!isHelloOkPayload(payload)) {
      throw new Error('Gateway connect response was not hello-ok')
    }

    this.signatureVersion = signatureVersion
    this.state = await this.stateStore.saveDeviceAuth(payload.auth ?? this.state.auth)
    this.markConnected()

    log(
      'client',
      `Connected as ${this.config.role} on ${payload.server.connId} (gateway ${payload.server.version})`,
    )

    if (payload.auth?.deviceToken) {
      log(
        'client',
        `Persisted device token for role ${payload.auth.role ?? this.config.role}`,
      )
    }
  }

  private buildConnectParams(
    challenge: DeviceChallenge,
    version: SignatureVersion,
  ): ConnectRequestParams {
    const auth = resolveConnectAuth(this.config.gatewayToken, this.state.auth)
    const device = buildSignedDeviceChallenge(
      this.state.device,
      challenge,
      auth,
      {
        clientId: this.config.client.id,
        clientMode: this.config.client.mode,
        deviceFamily: this.config.client.deviceFamily,
        platform: this.config.client.platform,
        role: this.config.role,
        scopes: this.config.scopes,
      },
      version,
    )

    return {
      auth,
      caps: [],
      client: {
        deviceFamily: this.config.client.deviceFamily,
        id: this.config.client.id,
        mode: this.config.client.mode,
        platform: this.config.client.platform,
        version: this.config.client.version,
      },
      commands: [],
      device,
      locale: this.config.locale,
      maxProtocol: 3,
      minProtocol: 3,
      permissions: {},
      role: this.config.role,
      scopes: this.config.scopes,
      userAgent: this.config.userAgent,
    }
  }

  private async sendRequest(
    method: string,
    params: unknown,
  ): Promise<unknown> {
    const socket = this.socket

    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not open')
    }

    const id = randomUUID()
    const frame = JSON.stringify({
      type: 'req',
      id,
      method,
      params,
    })

    if (method !== 'connect') {
      log('outbound', `req:${method} ${id}`)
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id)
        reject(new Error(`Timed out waiting for response to ${method}`))
      }, this.config.requestTimeoutMs)

      this.pendingRequests.set(id, {
        reject,
        resolve,
        timeout,
      })

      socket.send(frame, (error) => {
        if (!error) {
          return
        }

        clearTimeout(timeout)
        this.pendingRequests.delete(id)
        reject(error)
      })
    })
  }

  private handleHandshakeFailure(error: unknown): void {
    if (error instanceof GatewayResponseError) {
      const details = error.details ? ` ${JSON.stringify(error.details)}` : ''
      log('client', `Connect failed: ${error.code} ${error.message}${details}`)

      if (this.signatureVersion === 'v3' && shouldRetryWithV2(error)) {
        this.signatureVersion = 'v2'
        log(
          'client',
          'Retrying handshake with v2 signature payload format for compatibility',
        )
        this.nextReconnectDelayMs = 0
      }
    } else {
      log(
        'client',
        `Handshake failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    this.closeSocket(1000, 'handshake retry')
  }

  private closeSocket(code: number, reason: string): void {
    if (!this.socket || this.socket.readyState > WebSocket.OPEN) {
      return
    }

    this.socket.close(code, reason)
  }

  private scheduleReconnect(delayMs = this.config.reconnectDelayMs): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    log('transport', `Reconnecting in ${delayMs}ms`)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.connect()
    }, delayMs)
  }

  private rejectPendingRequests(error: Error): void {
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timeout)
      pending.reject(error)
      this.pendingRequests.delete(id)
    }
  }

  private waitUntilConnected(): Promise<void> {
    if (this.connected) {
      return Promise.resolve()
    }

    return new Promise((resolve, reject) => {
      let waiter: PendingReadyWaiter | undefined

      const timeout = setTimeout(() => {
        if (!waiter) {
          return
        }

        this.readyWaiters.delete(waiter)
        reject(new Error('Timed out waiting for Gateway connection'))
      }, this.config.requestTimeoutMs)

      waiter = {
        reject: (error) => {
          clearTimeout(timeout)
          reject(error)
        },
        resolve: () => {
          clearTimeout(timeout)
          resolve()
        },
        timeout,
      }

      this.readyWaiters.add(waiter)
    })
  }

  private markConnected(): void {
    this.connected = true
    this.resolveReadyWaiters()
    this.emit('gateway:ready')
  }

  private markDisconnected(): void {
    if (!this.connected) {
      return
    }

    this.connected = false
    this.emit('gateway:disconnected')
  }

  private resolveReadyWaiters(): void {
    for (const waiter of this.readyWaiters) {
      clearTimeout(waiter.timeout)
      waiter.resolve()
      this.readyWaiters.delete(waiter)
    }
  }

  private rejectReadyWaiters(error: Error): void {
    for (const waiter of this.readyWaiters) {
      clearTimeout(waiter.timeout)
      waiter.reject(error)
      this.readyWaiters.delete(waiter)
    }
  }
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

function isDeviceChallenge(value: unknown): value is DeviceChallenge {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'nonce' in value &&
      typeof value.nonce === 'string' &&
      value.nonce.length > 0 &&
      (!('ts' in value) || typeof value.ts === 'number'),
  )
}

function isHelloOkPayload(value: unknown): value is HelloOkPayload {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'type' in value &&
      value.type === 'hello-ok' &&
      'server' in value &&
      value.server &&
      typeof value.server === 'object' &&
      'connId' in value.server &&
      typeof value.server.connId === 'string' &&
      'version' in value.server &&
      typeof value.server.version === 'string',
  )
}

function log(channel: LogChannel, message: string): void {
  console.log(`[${new Date().toISOString()}] [${channel}] ${message}`)
}

function shouldRetryWithV2(error: GatewayResponseError): boolean {
  const haystack = `${error.code} ${error.message} ${stringifyDetails(error.details)}`
    .toLowerCase()

  return haystack.includes('device') && haystack.includes('signature')
}

function stringifyDetails(details: unknown): string {
  if (!details) {
    return ''
  }

  try {
    return JSON.stringify(details)
  } catch {
    return '[unserializable details]'
  }
}
