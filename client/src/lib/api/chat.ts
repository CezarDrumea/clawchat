import type {
  AbortChatResponse,
  SendChatMessageResponse,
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
