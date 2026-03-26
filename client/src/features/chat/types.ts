export type ChatConnectionState = 'connecting' | 'live' | 'offline'
export type ChatMessageRole = 'assistant' | 'user'
export type ChatMessageStatus = 'aborted' | 'complete' | 'error' | 'streaming'
export type ResolvedTheme = 'dark' | 'light'
export type ThemePreference = 'dark' | 'light' | 'system'

export interface ChatMessage {
  attachments?: SessionAttachment[]
  createdAt: string
  id: string
  role: ChatMessageRole
  runId?: string
  status: ChatMessageStatus
  text: string
}

export interface SessionAttachment {
  id: string
  mimeType: string
  name: string
  sizeBytes: number
  uploadedAt: string
  workspacePath: string
}

export interface ChatSnapshot {
  activeRunIds: string[]
  attachments: SessionAttachment[]
  gatewayConnected: boolean
  messages: ChatMessage[]
  sessionKey: string
}

export interface AbortChatResponse {
  runIds: string[]
  sessionKey: string
  status: 'idle' | 'requested'
}

export interface SendChatMessageResponse {
  assistantMessage: ChatMessage
  runId: string
  sessionKey: string
  status: 'in_flight' | 'ok' | 'started'
  userMessage: ChatMessage
}

export interface SessionAttachmentListResponse {
  attachments: SessionAttachment[]
  sessionKey: string
}

export interface SessionAttachmentRemoveResponse
  extends SessionAttachmentListResponse {
  removedAttachmentId?: string
}

export interface SessionAttachmentUploadResponse
  extends SessionAttachmentListResponse {
  added: SessionAttachment[]
}

export interface AssistantStartedEvent {
  assistantMessage: ChatMessage
  runId: string
  sessionKey: string
  status: 'in_flight' | 'ok' | 'started'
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

export interface OpenClawConfigValues {
  agentsWorkspace: string
  controlUiAllowedOrigins: string[]
  gatewayMode: string
}

export interface OpenClawConfigSnapshot {
  configPath: string
  raw: string
  restartRequired: true
  values: OpenClawConfigValues
}
