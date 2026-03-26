import { randomUUID } from 'node:crypto'

import {
  GatewayClient,
  GatewayResponseError,
} from '../gateway/gateway-client.js'
import { StreamBroker } from '../sse/stream-broker.js'

export type ChatMessageRole = 'assistant' | 'user'
export type ChatMessageStatus = 'aborted' | 'complete' | 'error' | 'streaming'

export interface ChatMessage {
  createdAt: string
  id: string
  role: ChatMessageRole
  runId?: string
  status: ChatMessageStatus
  text: string
}

export interface ChatSnapshot {
  gatewayConnected: boolean
  messages: ChatMessage[]
  sessionKey: string
}

export interface SendMessageResult {
  assistantMessage: ChatMessage
  runId: string
  sessionKey: string
  status: ChatSendStatus
  userMessage: ChatMessage
}

type ChatSendStatus = 'in_flight' | 'ok' | 'started'

interface ActiveRun {
  assistantMessageId: string
  lastState?: ChatEventPayload['state']
  lastSnapshot: string
  seq: number
  text: string
}

interface ChatEventPayload {
  errorMessage?: string
  message?: unknown
  runId: string
  seq: number
  sessionKey: string
  state: 'aborted' | 'delta' | 'error' | 'final'
  stopReason?: string
}

interface ChatSendAck {
  runId: string
  status: ChatSendStatus
}

interface SessionState {
  activeRuns: Map<string, ActiveRun>
  messages: ChatMessage[]
}

export class ChatService {
  private readonly sessionKeyByRunId = new Map<string, string>()
  private readonly sessions = new Map<string, SessionState>()

  constructor(
    private readonly gatewayClient: GatewayClient,
    private readonly streamBroker: StreamBroker,
    private readonly defaultSessionKey: string,
  ) {}

  start(): void {
    this.gatewayClient.on('gateway:event:chat', this.handleChatEvent)
  }

  stop(): void {
    this.gatewayClient.off('gateway:event:chat', this.handleChatEvent)
  }

  getSessionSnapshot(sessionKey: string | undefined): ChatSnapshot {
    const normalizedSessionKey = this.normalizeSessionKey(sessionKey)
    const session = this.ensureSession(normalizedSessionKey)

    return {
      gatewayConnected: this.gatewayClient.isConnected(),
      messages: session.messages.map((message) => ({ ...message })),
      sessionKey: normalizedSessionKey,
    }
  }

  async sendMessage(input: {
    sessionKey?: string
    text: string
  }): Promise<SendMessageResult> {
    const sessionKey = this.normalizeSessionKey(input.sessionKey)
    const text = input.text.trim()

    if (!text) {
      throw new Error('Message text is required')
    }

    const ack = await this.gatewayClient.request<ChatSendAck>('chat.send', {
      idempotencyKey: randomUUID(),
      message: text,
      sessionKey,
    })

    if (!isChatSendAck(ack)) {
      throw new Error('Gateway returned an invalid chat.send response')
    }

    const session = this.ensureSession(sessionKey)
    const userMessage = createMessage('user', 'complete', text)
    const assistantMessage = createMessage('assistant', 'streaming', '', ack.runId)

    session.messages.push(userMessage, assistantMessage)
    session.activeRuns.set(ack.runId, {
      assistantMessageId: assistantMessage.id,
      lastState: undefined,
      lastSnapshot: '',
      seq: -1,
      text: '',
    })
    this.sessionKeyByRunId.set(ack.runId, sessionKey)

    const payload: SendMessageResult = {
      assistantMessage,
      runId: ack.runId,
      sessionKey,
      status: ack.status,
      userMessage,
    }

    this.streamBroker.publish(sessionKey, 'assistant.started', payload)

    return payload
  }

  private readonly handleChatEvent = (payload: unknown): void => {
    if (!isChatEventPayload(payload)) {
      return
    }

    const sessionKey = this.resolveSessionKey(payload.sessionKey, payload.runId)
    const session = this.ensureSession(sessionKey)
    const run = this.ensureRun(session, payload, sessionKey)

    if (payload.seq < run.seq) {
      return
    }

    if (payload.seq === run.seq && payload.state === run.lastState) {
      return
    }

    run.seq = payload.seq
    run.lastState = payload.state

    const assistantMessage = session.messages.find(
      (message) => message.id === run.assistantMessageId,
    )

    if (!assistantMessage) {
      return
    }

    const candidateText = extractMessageText(payload.message)
    const textUpdate = mergeRunText(run, candidateText)
    run.lastSnapshot = candidateText || run.lastSnapshot
    run.text = textUpdate.nextText
    assistantMessage.text = textUpdate.nextText

    switch (payload.state) {
      case 'delta': {
        if (!textUpdate.delta) {
          return
        }

        assistantMessage.status = 'streaming'
        this.streamBroker.publish(sessionKey, 'assistant.delta', {
          delta: textUpdate.delta,
          messageId: assistantMessage.id,
          runId: payload.runId,
          sessionKey,
          text: assistantMessage.text,
        } satisfies AssistantDeltaEvent)
        return
      }

      case 'final': {
        assistantMessage.status = 'complete'
        session.activeRuns.delete(payload.runId)
        this.sessionKeyByRunId.delete(payload.runId)
        this.streamBroker.publish(sessionKey, 'assistant.final', {
          messageId: assistantMessage.id,
          runId: payload.runId,
          sessionKey,
          stopReason: payload.stopReason,
          text: assistantMessage.text,
        } satisfies AssistantFinalEvent)
        return
      }

      case 'aborted': {
        assistantMessage.status = 'aborted'
        session.activeRuns.delete(payload.runId)
        this.sessionKeyByRunId.delete(payload.runId)
        this.streamBroker.publish(sessionKey, 'assistant.aborted', {
          messageId: assistantMessage.id,
          runId: payload.runId,
          sessionKey,
          stopReason: payload.stopReason,
          text: assistantMessage.text,
        } satisfies AssistantAbortedEvent)
        return
      }

      case 'error': {
        assistantMessage.status = 'error'
        session.activeRuns.delete(payload.runId)
        this.sessionKeyByRunId.delete(payload.runId)
        this.streamBroker.publish(sessionKey, 'assistant.error', {
          errorMessage: payload.errorMessage ?? 'The run failed before completion.',
          messageId: assistantMessage.id,
          runId: payload.runId,
          sessionKey,
          text: assistantMessage.text,
        } satisfies AssistantErrorEvent)
      }
    }
  }

  private ensureRun(
    session: SessionState,
    payload: ChatEventPayload,
    sessionKey: string,
  ): ActiveRun {
    const existingRun = session.activeRuns.get(payload.runId)

    if (existingRun) {
      return existingRun
    }

    const assistantMessage = createMessage(
      'assistant',
      'streaming',
      '',
      payload.runId,
    )
    session.messages.push(assistantMessage)

    const nextRun: ActiveRun = {
      assistantMessageId: assistantMessage.id,
      lastState: undefined,
      lastSnapshot: '',
      seq: -1,
      text: '',
    }
    session.activeRuns.set(payload.runId, nextRun)
    this.sessionKeyByRunId.set(payload.runId, sessionKey)

    this.streamBroker.publish(sessionKey, 'assistant.started', {
      assistantMessage,
      runId: payload.runId,
      sessionKey,
      status: 'started',
    } satisfies AssistantStartedEvent)

    return nextRun
  }

  private ensureSession(sessionKey: string): SessionState {
    const existingSession = this.sessions.get(sessionKey)

    if (existingSession) {
      return existingSession
    }

    const nextSession: SessionState = {
      activeRuns: new Map(),
      messages: [],
    }
    this.sessions.set(sessionKey, nextSession)
    return nextSession
  }

  private normalizeSessionKey(sessionKey: string | undefined): string {
    const normalized = sessionKey?.trim()
    return normalized || this.defaultSessionKey
  }

  private resolveSessionKey(
    gatewaySessionKey: string,
    runId: string,
  ): string {
    const mappedSessionKey = this.sessionKeyByRunId.get(runId)

    if (mappedSessionKey) {
      return mappedSessionKey
    }

    return stripAgentPrefix(gatewaySessionKey)
  }
}

export interface AssistantStartedEvent {
  assistantMessage: ChatMessage
  runId: string
  sessionKey: string
  status: ChatSendStatus
  userMessage?: ChatMessage
}

export interface AssistantDeltaEvent {
  delta: string
  messageId: string
  runId: string
  sessionKey: string
  text: string
}

export interface AssistantFinalEvent {
  messageId: string
  runId: string
  sessionKey: string
  stopReason?: string
  text: string
}

export interface AssistantErrorEvent {
  errorMessage: string
  messageId: string
  runId: string
  sessionKey: string
  text: string
}

export interface AssistantAbortedEvent {
  messageId: string
  runId: string
  sessionKey: string
  stopReason?: string
  text: string
}

export function getErrorPayload(error: unknown): {
  code?: string
  message: string
} {
  if (error instanceof GatewayResponseError) {
    return {
      code: error.code,
      message: error.message,
    }
  }

  if (error instanceof Error) {
    return {
      message: error.message,
    }
  }

  return {
    message: String(error),
  }
}

function createMessage(
  role: ChatMessageRole,
  status: ChatMessageStatus,
  text: string,
  runId?: string,
): ChatMessage {
  return {
    createdAt: new Date().toISOString(),
    id: randomUUID(),
    role,
    runId,
    status,
    text,
  }
}

function mergeRunText(
  run: ActiveRun,
  candidateText: string,
): {
  delta: string
  nextText: string
} {
  if (!candidateText) {
    return {
      delta: '',
      nextText: run.text,
    }
  }

  if (candidateText === run.lastSnapshot) {
    return {
      delta: '',
      nextText: run.text,
    }
  }

  if (
    run.lastSnapshot &&
    candidateText.startsWith(run.lastSnapshot) &&
    candidateText.length >= run.lastSnapshot.length
  ) {
    const delta = candidateText.slice(run.lastSnapshot.length)
    return {
      delta,
      nextText: run.text + delta,
    }
  }

  if (candidateText.startsWith(run.text) && candidateText.length >= run.text.length) {
    const delta = candidateText.slice(run.text.length)
    return {
      delta,
      nextText: candidateText,
    }
  }

  return {
    delta: candidateText,
    nextText: run.text + candidateText,
  }
}

function isChatSendAck(value: unknown): value is ChatSendAck {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'runId' in value &&
      typeof value.runId === 'string' &&
      value.runId.length > 0 &&
      'status' in value &&
      (value.status === 'started' || value.status === 'in_flight' || value.status === 'ok'),
  )
}

function isChatEventPayload(value: unknown): value is ChatEventPayload {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'runId' in value &&
      typeof value.runId === 'string' &&
      'sessionKey' in value &&
      typeof value.sessionKey === 'string' &&
      'seq' in value &&
      typeof value.seq === 'number' &&
      'state' in value &&
      (value.state === 'delta' ||
        value.state === 'final' ||
        value.state === 'aborted' ||
        value.state === 'error'),
  )
}

function extractMessageText(message: unknown): string {
  if (typeof message === 'string') {
    return message
  }

  if (Array.isArray(message)) {
    return message.map(extractMessageText).join('')
  }

  if (!isRecord(message)) {
    return ''
  }

  for (const key of ['text', 'delta', 'value']) {
    const value = message[key]

    if (typeof value === 'string') {
      return value
    }
  }

  for (const key of ['content', 'parts', 'items', 'chunks', 'children']) {
    const value = message[key]

    if (value !== undefined) {
      const nestedText = extractMessageText(value)

      if (nestedText) {
        return nestedText
      }
    }
  }

  for (const key of ['message', 'outputText']) {
    const value = message[key]

    if (value !== undefined) {
      const nestedText = extractMessageText(value)

      if (nestedText) {
        return nestedText
      }
    }
  }

  return Object.entries(message)
    .filter(([key]) => !IGNORED_MESSAGE_KEYS.has(key))
    .map(([, value]) => extractMessageText(value))
    .join('')
}

const IGNORED_MESSAGE_KEYS = new Set([
  'createdAt',
  'id',
  'index',
  'kind',
  'metadata',
  'role',
  'seq',
  'status',
  'timestamp',
  'type',
  'usage',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function stripAgentPrefix(sessionKey: string): string {
  const match = /^agent:[^:]+:(.+)$/.exec(sessionKey)
  return match?.[1] ?? sessionKey
}
