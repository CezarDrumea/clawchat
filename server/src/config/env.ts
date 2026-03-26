import { resolveOpenClawWorkspaceRoot } from '../sessions/session-attachment-store.js'
import { resolveOpenClawConfigPath } from './openclaw-config.js'

const DEFAULT_GATEWAY_WS_URL = 'ws://openclaw-gateway:18789'
const DEFAULT_GATEWAY_RECONNECT_DELAY_MS = 3000
const DEFAULT_GATEWAY_REQUEST_TIMEOUT_MS = 10000
const DEFAULT_STATE_FILE_PATH = './state/gateway-client-state.json'
const DEFAULT_GATEWAY_CLIENT_ID = 'gateway-client'
const DEFAULT_GATEWAY_CLIENT_MODE = 'backend'
const DEFAULT_GATEWAY_CLIENT_VERSION = '0.1.0'
const DEFAULT_GATEWAY_PLATFORM = 'linux'
const DEFAULT_GATEWAY_DEVICE_FAMILY = 'docker'
const DEFAULT_GATEWAY_ROLE = 'operator'
const DEFAULT_GATEWAY_SCOPES = ['operator.read', 'operator.write']
const DEFAULT_LOCALE = 'en-US'
const DEFAULT_SERVER_PORT = 3001
const DEFAULT_SESSION_KEY = 'main'

export interface GatewayClientMetadata {
  id: string
  mode: string
  version: string
  platform: string
  deviceFamily: string
}

export interface GatewayConfig {
  gatewayWsUrl: string
  gatewayToken: string
  reconnectDelayMs: number
  requestTimeoutMs: number
  stateFilePath: string
  role: string
  scopes: string[]
  locale: string
  userAgent: string
  client: GatewayClientMetadata
}

export interface ServerConfig {
  defaultSessionKey: string
  openclawConfigPath: string
  openclawWorkspaceRoot: string
  port: number
}

export function readGatewayConfig(
  env: NodeJS.ProcessEnv = process.env,
): GatewayConfig {
  const client = {
    id: env.GATEWAY_CLIENT_ID?.trim() || DEFAULT_GATEWAY_CLIENT_ID,
    mode: env.GATEWAY_CLIENT_MODE?.trim() || DEFAULT_GATEWAY_CLIENT_MODE,
    version: env.GATEWAY_CLIENT_VERSION?.trim() || DEFAULT_GATEWAY_CLIENT_VERSION,
    platform: env.GATEWAY_CLIENT_PLATFORM?.trim() || DEFAULT_GATEWAY_PLATFORM,
    deviceFamily:
      env.GATEWAY_DEVICE_FAMILY?.trim() || DEFAULT_GATEWAY_DEVICE_FAMILY,
  }

  return {
    gatewayWsUrl: env.GATEWAY_WS_URL?.trim() || DEFAULT_GATEWAY_WS_URL,
    gatewayToken: requireNonEmptyString(
      env.GATEWAY_TOKEN ?? env.OPENCLAW_GATEWAY_TOKEN,
      'GATEWAY_TOKEN',
    ),
    reconnectDelayMs: parsePositiveInt(
      env.GATEWAY_RECONNECT_DELAY_MS,
      DEFAULT_GATEWAY_RECONNECT_DELAY_MS,
    ),
    requestTimeoutMs: parsePositiveInt(
      env.GATEWAY_REQUEST_TIMEOUT_MS,
      DEFAULT_GATEWAY_REQUEST_TIMEOUT_MS,
    ),
    stateFilePath: env.GATEWAY_STATE_FILE_PATH?.trim() || DEFAULT_STATE_FILE_PATH,
    role: env.GATEWAY_ROLE?.trim() || DEFAULT_GATEWAY_ROLE,
    scopes: parseScopes(env.GATEWAY_SCOPES),
    locale: env.GATEWAY_LOCALE?.trim() || DEFAULT_LOCALE,
    userAgent:
      env.GATEWAY_USER_AGENT?.trim() || `clawchat-server/${client.version}`,
    client,
  }
}

export function readServerConfig(
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  return {
    defaultSessionKey:
      env.DEFAULT_SESSION_KEY?.trim() || DEFAULT_SESSION_KEY,
    openclawConfigPath: resolveOpenClawConfigPath(env),
    openclawWorkspaceRoot: resolveOpenClawWorkspaceRoot(env),
    port: parsePositiveInt(env.SERVER_PORT, DEFAULT_SERVER_PORT),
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

function parseScopes(value: string | undefined): string[] {
  if (!value) {
    return [...DEFAULT_GATEWAY_SCOPES]
  }

  const scopes = value
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean)

  return scopes.length > 0 ? scopes : [...DEFAULT_GATEWAY_SCOPES]
}

function requireNonEmptyString(
  value: string | undefined,
  variableName: string,
): string {
  const normalized = value?.trim()

  if (!normalized) {
    throw new Error(`${variableName} is required`)
  }

  return normalized
}
