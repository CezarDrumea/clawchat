import type {
  OpenClawConfigSnapshot,
  OpenClawConfigValues,
} from '../../features/chat/types.ts'

export async function getOpenClawConfig(): Promise<OpenClawConfigSnapshot> {
  const response = await fetch('/api/openclaw/config')
  const payload = (await response.json()) as {
    error?: {
      message: string
    }
  } & Partial<OpenClawConfigSnapshot>

  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'Config load failed')
  }

  assertConfigSnapshot(payload)
  return payload
}

export async function updateOpenClawConfig(
  input: OpenClawConfigValues,
): Promise<OpenClawConfigSnapshot> {
  const response = await fetch('/api/openclaw/config', {
    body: JSON.stringify(input),
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'PUT',
  })

  const payload = (await response.json()) as {
    error?: {
      message: string
    }
  } & Partial<OpenClawConfigSnapshot>

  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'Config save failed')
  }

  assertConfigSnapshot(payload)
  return payload
}

function assertConfigSnapshot(
  payload: Partial<OpenClawConfigSnapshot>,
): asserts payload is OpenClawConfigSnapshot {
  if (
    typeof payload.configPath !== 'string' ||
    typeof payload.raw !== 'string' ||
    payload.restartRequired !== true ||
    !payload.values ||
    typeof payload.values.agentsWorkspace !== 'string' ||
    typeof payload.values.gatewayMode !== 'string' ||
    !Array.isArray(payload.values.controlUiAllowedOrigins)
  ) {
    throw new Error('Server returned an invalid OpenClaw config response')
  }
}
