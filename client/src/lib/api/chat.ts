import type { SendChatMessageResponse } from '../../features/chat/types.ts'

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
