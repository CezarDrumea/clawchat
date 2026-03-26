import { randomUUID } from 'node:crypto'

import {
  GatewayClient,
  GatewayResponseError,
} from '../gateway/gateway-client.js'
import {
  extractInjectedAttachmentMessage,
  injectAttachmentContext,
  type SessionAttachment,
  type SessionAttachmentRemoveResult,
  SessionAttachmentStore,
  type SessionAttachmentUpload,
  type SessionAttachmentUploadResult,
  stripInjectedAttachmentContext,
} from './session-attachment-store.js'
import { StreamBroker } from '../sse/stream-broker.js'

export type ChatMessageRole = 'assistant' | 'user'
export type ChatMessageStatus = 'aborted' | 'complete' | 'error' | 'streaming'
type ChatSendStatus = 'in_flight' | 'ok' | 'started'

const MAX_RUN_LOG_ENTRIES = 40
const SECRET_KEY_PATTERN = /(authorization|secret|signature|token|api[-_]?key)/i

export interface ChatMessage {
  attachments?: SessionAttachment[]
  createdAt: string
  id: string
  role: ChatMessageRole
  runId?: string
  status: ChatMessageStatus
  text: string
}

export interface ChatSnapshot {
  activeRunIds: string[]
  attachments: SessionAttachment[]
  gatewayConnected: boolean
  messages: ChatMessage[]
  sessionKey: string
}

export interface AbortSessionResult {
  runIds: string[]
  sessionKey: string
  status: 'idle' | 'requested'
}

export interface RunLogEntry {
  capturedAt: string
  event: string
  payload: unknown
  runId: string
  sessionKey: string
}

export interface SendMessageResult {
  assistantMessage: ChatMessage
  runId: string
  sessionKey: string
  status: ChatSendStatus
  userMessage: ChatMessage
}

interface ActiveRun {
  assistantMessageId: string
  lastState?: ChatEventPayload['state']
  lastSnapshot: string
  seq: number
  text: string
}

interface ChatHistoryMessage {
  __openclaw?: {
    id?: string
    seq?: number
  }
  content?: unknown
  role?: string
  stopReason?: string
  timestamp?: number
}

interface ChatHistoryResponse {
  messages: ChatHistoryMessage[]
  sessionId?: string
  sessionKey: string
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
  historyLoaded: boolean
  historyPromise?: Promise<void>
  messages: ChatMessage[]
}

export class ChatService {
  private readonly runLogs = new Map<string, RunLogEntry[]>()
  private readonly sessionKeyByRunId = new Map<string, string>()
  private readonly sessions = new Map<string, SessionState>()

  constructor(
    private readonly gatewayClient: GatewayClient,
    private readonly sessionAttachmentStore: SessionAttachmentStore,
    private readonly streamBroker: StreamBroker,
    private readonly defaultSessionKey: string,
  ) {}

  start(): void {
    this.gatewayClient.on('gateway:event:chat', this.handleChatEvent)
    this.gatewayClient.on('gateway:event', this.handleGatewayFrame)
  }

  stop(): void {
    this.gatewayClient.off('gateway:event:chat', this.handleChatEvent)
    this.gatewayClient.off('gateway:event', this.handleGatewayFrame)
  }

  async getSessionSnapshot(sessionKey: string | undefined): Promise<ChatSnapshot> {
    const normalizedSessionKey = this.normalizeSessionKey(sessionKey)
    const session = await this.ensureSessionHydrated(normalizedSessionKey)
    const attachments = await this.sessionAttachmentStore.listAttachments(
      normalizedSessionKey,
    )

    return {
      activeRunIds: [...session.activeRuns.keys()],
      attachments,
      gatewayConnected: this.gatewayClient.isConnected(),
      messages: session.messages.map((message) => ({ ...message })),
      sessionKey: normalizedSessionKey,
    }
  }

  async getSessionAttachments(
    sessionKey: string | undefined,
  ): Promise<{
    attachments: SessionAttachment[]
    sessionKey: string
  }> {
    const normalizedSessionKey = this.normalizeSessionKey(sessionKey)

    return {
      attachments: await this.sessionAttachmentStore.listAttachments(
        normalizedSessionKey,
      ),
      sessionKey: normalizedSessionKey,
    }
  }

  getRunLogs(
    runId: string,
    limit = MAX_RUN_LOG_ENTRIES,
  ): {
    logs: RunLogEntry[]
    runId: string
  } {
    return {
      logs: [...(this.runLogs.get(runId) ?? [])].slice(-limit),
      runId,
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

    const session = await this.ensureSessionHydrated(sessionKey)
    const attachments = await this.sessionAttachmentStore.listAttachments(sessionKey)
    const ack = await this.gatewayClient.request<ChatSendAck>('chat.send', {
      idempotencyKey: randomUUID(),
      message: injectAttachmentContext(text, attachments),
      sessionKey,
    })

    if (!isChatSendAck(ack)) {
      throw new Error('Gateway returned an invalid chat.send response')
    }

    const userMessage = createMessage('user', 'complete', text, undefined, attachments)
    const assistantMessage = createMessage('assistant', 'streaming', '', ack.runId)

    session.messages = mergeMessages(session.messages, [userMessage, assistantMessage])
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

  async removeSessionAttachment(input: {
    attachmentId: string
    sessionKey?: string
  }): Promise<SessionAttachmentRemoveResult> {
    const sessionKey = this.normalizeSessionKey(input.sessionKey)

    return this.sessionAttachmentStore.removeAttachment(
      sessionKey,
      input.attachmentId,
    )
  }

  async saveSessionAttachments(input: {
    sessionKey?: string
    uploads: SessionAttachmentUpload[]
  }): Promise<SessionAttachmentUploadResult> {
    const sessionKey = this.normalizeSessionKey(input.sessionKey)

    return this.sessionAttachmentStore.saveAttachments(sessionKey, input.uploads)
  }

  async abortSession(input: {
    sessionKey?: string
  }): Promise<AbortSessionResult> {
    const sessionKey = this.normalizeSessionKey(input.sessionKey)
    const session = await this.ensureSessionHydrated(sessionKey)
    const runIds = [...session.activeRuns.keys()]

    if (runIds.length === 0) {
      return {
        runIds: [],
        sessionKey,
        status: 'idle',
      }
    }

    await this.gatewayClient.request('chat.abort', {
      sessionKey,
    })

    return {
      runIds,
      sessionKey,
      status: 'requested',
    }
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

  private readonly handleGatewayFrame = (frame: unknown): void => {
    if (!isGatewayEventFrame(frame)) {
      return
    }

    const runId = resolveRunId(frame.payload)

    if (!runId) {
      return
    }

    const sessionKey = resolveFrameSessionKey(
      frame.payload,
      runId,
      this.sessionKeyByRunId,
    )
    const entries = this.runLogs.get(runId) ?? []
    entries.push({
      capturedAt: new Date().toISOString(),
      event: frame.event,
      payload: redactSecrets(frame.payload),
      runId,
      sessionKey,
    })

    if (entries.length > MAX_RUN_LOG_ENTRIES) {
      entries.splice(0, entries.length - MAX_RUN_LOG_ENTRIES)
    }

    this.runLogs.set(runId, entries)
  }

  private async ensureSessionHydrated(sessionKey: string): Promise<SessionState> {
    const session = this.ensureSession(sessionKey)

    if (session.historyLoaded) {
      return session
    }

    if (!session.historyPromise) {
      session.historyPromise = this.loadSessionHistory(sessionKey, session).finally(() => {
        session.historyPromise = undefined
      })
    }

    await session.historyPromise
    return session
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
    session.messages = mergeMessages(session.messages, [assistantMessage])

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
      historyLoaded: false,
      messages: [],
    }
    this.sessions.set(sessionKey, nextSession)
    return nextSession
  }

  private async loadSessionHistory(
    sessionKey: string,
    session: SessionState,
  ): Promise<void> {
    const payload = await this.gatewayClient.request<ChatHistoryResponse>('chat.history', {
      sessionKey,
    })

    if (!isChatHistoryResponse(payload)) {
      throw new Error('Gateway returned an invalid chat.history response')
    }

    const historyMessages = payload.messages
      .map((message) => normalizeHistoryMessage(message, payload.sessionKey))
      .filter((message): message is ChatMessage => Boolean(message))

    session.messages = mergeMessages(session.messages, historyMessages)
    session.historyLoaded = true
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
  attachments?: SessionAttachment[],
): ChatMessage {
  return {
    attachments:
      attachments && attachments.length > 0
        ? attachments.map((attachment) => ({ ...attachment }))
        : undefined,
    createdAt: new Date().toISOString(),
    id: randomUUID(),
    role,
    runId,
    status,
    text,
  }
}

function mergeMessages(
  currentMessages: ChatMessage[],
  nextMessages: ChatMessage[],
): ChatMessage[] {
  const merged = [...currentMessages]

  for (const nextMessage of nextMessages) {
    const existingIndex = merged.findIndex((message) => message.id === nextMessage.id)

    if (existingIndex >= 0) {
      merged[existingIndex] = {
        ...merged[existingIndex],
        ...nextMessage,
      }
      continue
    }

    merged.push(nextMessage)
  }

  return merged.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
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

function isChatHistoryResponse(value: unknown): value is ChatHistoryResponse {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'sessionKey' in value &&
      typeof value.sessionKey === 'string' &&
      'messages' in value &&
      Array.isArray(value.messages),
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
    return message.map(extractMessageText).filter(Boolean).join('')
  }

  if (!isRecord(message)) {
    return ''
  }

  if (message.type === 'thinking') {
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
  'thinking',
  'timestamp',
  'type',
  'usage',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isGatewayEventFrame(
  value: unknown,
): value is {
  event: string
  payload?: unknown
} {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'event' in value &&
      typeof value.event === 'string',
  )
}

function stripAgentPrefix(sessionKey: string): string {
  const match = /^agent:[^:]+:(.+)$/.exec(sessionKey)
  return match?.[1] ?? sessionKey
}

function normalizeHistoryMessage(
  message: ChatHistoryMessage,
  sessionKey: string,
): ChatMessage | null {
  const role = message.role === 'assistant' || message.role === 'user' ? message.role : null

  if (!role) {
    return null
  }

  const extractedText = extractMessageText(message.content)

  if (!extractedText) {
    return null
  }

  const extractedMessage =
    role === 'user'
      ? extractInjectedAttachmentMessage(extractedText)
      : {
          attachments: [] as SessionAttachment[],
          text: extractedText,
        }

  if (!extractedMessage.text) {
    return null
  }

  return {
    attachments:
      extractedMessage.attachments.length > 0
        ? extractedMessage.attachments
        : undefined,
    createdAt: new Date(message.timestamp ?? Date.now()).toISOString(),
    id: resolveHistoryMessageId(message, sessionKey),
    role,
    status: message.stopReason === 'abort' ? 'aborted' : 'complete',
    text: role === 'user' ? extractedMessage.text : extractedText,
  }
}

function resolveHistoryMessageId(
  message: ChatHistoryMessage,
  sessionKey: string,
): string {
  const openclawId = message.__openclaw?.id?.trim()

  if (openclawId) {
    return `history:${openclawId}`
  }

  const openclawSeq = message.__openclaw?.seq

  if (typeof openclawSeq === 'number') {
    return `history:${sessionKey}:${openclawSeq}`
  }

  return `history:${sessionKey}:${message.timestamp ?? randomUUID()}`
}

function resolveRunId(payload: unknown): string | null {
  if (!isRecord(payload) || typeof payload.runId !== 'string' || payload.runId.length === 0) {
    return null
  }

  return payload.runId
}

function resolveFrameSessionKey(
  payload: unknown,
  runId: string,
  sessionKeyByRunId: Map<string, string>,
): string {
  const mappedSessionKey = sessionKeyByRunId.get(runId)

  if (mappedSessionKey) {
    return mappedSessionKey
  }

  if (isRecord(payload) && typeof payload.sessionKey === 'string') {
    return stripAgentPrefix(payload.sessionKey)
  }

  return 'unknown'
}

function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item))
  }

  if (!isRecord(value)) {
    return value
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entryValue]) => {
      if (SECRET_KEY_PATTERN.test(key)) {
        return [key, '[redacted]']
      }

      return [key, redactSecrets(entryValue)]
    }),
  )
}
