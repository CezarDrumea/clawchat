const DEFAULT_GATEWAY_WS_URL = 'ws://openclaw-gateway:18789'
const DEFAULT_PROBE_RETRY_DELAY_MS = 3000

export interface ProbeConfig {
  gatewayWsUrl: string
  probeRetryDelayMs: number
}

export function readProbeConfig(env: NodeJS.ProcessEnv = process.env): ProbeConfig {
  return {
    gatewayWsUrl: env.GATEWAY_WS_URL?.trim() || DEFAULT_GATEWAY_WS_URL,
    probeRetryDelayMs: parsePositiveInt(
      env.PROBE_RETRY_DELAY_MS,
      DEFAULT_PROBE_RETRY_DELAY_MS,
    ),
  }
}

function parsePositiveInt(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) {
    return fallback
  }

  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
