interface ApiErrorPayload {
  error?: {
    code?: string
    message: string
  }
}

export async function readApiPayload<T>(
  response: Response,
  fallbackMessage: string,
): Promise<T & ApiErrorPayload> {
  const payload = (await response.json()) as T & ApiErrorPayload

  if (!response.ok) {
    throw new Error(payload.error?.message ?? fallbackMessage)
  }

  return payload
}
