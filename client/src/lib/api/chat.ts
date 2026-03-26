import type {
  AbortChatResponse,
  SendChatMessageResponse,
  SessionAttachmentListResponse,
  SessionAttachmentRemoveResponse,
  SessionAttachmentUploadResponse,
} from '../../features/chat/types.ts'

export async function sendChatMessage(input: {
  sessionKey: string
  text: string
}): Promise<SendChatMessageResponse> {
  const response = await fetch('/api/chat/messages', {
    body: JSON.stringify(input),
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
  })

  const payload = (await response.json()) as {
    error?: {
      code?: string
      message: string
    }
  } & Partial<SendChatMessageResponse>

  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'Message send failed')
  }

  if (
    !payload.userMessage ||
    !payload.assistantMessage ||
    typeof payload.runId !== 'string' ||
    typeof payload.status !== 'string' ||
    typeof payload.sessionKey !== 'string'
  ) {
    throw new Error('Server returned an invalid send response')
  }

  return payload as SendChatMessageResponse
}

export async function abortChatSession(input: {
  sessionKey: string
}): Promise<AbortChatResponse> {
  const response = await fetch('/api/chat/abort', {
    body: JSON.stringify(input),
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
  })

  const payload = (await response.json()) as {
    error?: {
      code?: string
      message: string
    }
  } & Partial<AbortChatResponse>

  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'Abort failed')
  }

  if (
    !Array.isArray(payload.runIds) ||
    typeof payload.sessionKey !== 'string' ||
    (payload.status !== 'idle' && payload.status !== 'requested')
  ) {
    throw new Error('Server returned an invalid abort response')
  }

  return payload as AbortChatResponse
}

export async function getChatAttachments(input: {
  sessionKey: string
}): Promise<SessionAttachmentListResponse> {
  const response = await fetch(
    `/api/chat/attachments?sessionKey=${encodeURIComponent(input.sessionKey)}`,
  )

  return await readAttachmentPayload<SessionAttachmentListResponse>(
    response,
    'Attachment list load failed',
  )
}

export async function removeChatAttachment(input: {
  attachmentId: string
  sessionKey: string
}): Promise<SessionAttachmentRemoveResponse> {
  const response = await fetch(
    `/api/chat/attachments/${encodeURIComponent(
      input.attachmentId,
    )}?sessionKey=${encodeURIComponent(input.sessionKey)}`,
    {
      method: 'DELETE',
    },
  )

  return await readAttachmentPayload<SessionAttachmentRemoveResponse>(
    response,
    'Attachment remove failed',
  )
}

export async function uploadChatAttachments(input: {
  files: File[]
  sessionKey: string
}): Promise<SessionAttachmentUploadResponse> {
  const formData = new FormData()
  formData.set('sessionKey', input.sessionKey)

  for (const file of input.files) {
    formData.append('files', file)
  }

  const response = await fetch('/api/chat/attachments', {
    body: formData,
    method: 'POST',
  })

  return await readAttachmentPayload<SessionAttachmentUploadResponse>(
    response,
    'Attachment upload failed',
  )
}

async function readAttachmentPayload<T extends {
  attachments?: unknown
  sessionKey?: unknown
}>(response: Response, fallbackMessage: string): Promise<T> {
  const payload = (await response.json()) as {
    error?: {
      code?: string
      message: string
    }
  } & T

  if (!response.ok) {
    throw new Error(payload.error?.message ?? fallbackMessage)
  }

  if (
    !Array.isArray(payload.attachments) ||
    typeof payload.sessionKey !== 'string'
  ) {
    throw new Error('Server returned an invalid attachment response')
  }

  return payload
}
