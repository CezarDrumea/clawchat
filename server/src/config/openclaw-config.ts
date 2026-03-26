import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import JSON5 from 'json5'

const DEFAULT_GATEWAY_MODE = 'local'
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:18789',
  'http://127.0.0.1:18789',
]
const DEFAULT_WORKSPACE = '~/.openclaw/workspace'
const DEFAULT_CONFIG_PATH_CANDIDATES = [
  'openclaw/config/openclaw.json',
  '../openclaw/config/openclaw.json',
]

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

interface OpenClawConfigDocument {
  agents?: {
    defaults?: {
      workspace?: unknown
      [key: string]: unknown
    }
    [key: string]: unknown
  }
  gateway?: {
    controlUi?: {
      allowedOrigins?: unknown
      [key: string]: unknown
    }
    mode?: unknown
    [key: string]: unknown
  }
  [key: string]: unknown
}

interface LoadedConfigDocument {
  document: OpenClawConfigDocument
  raw: string
}

export class OpenClawConfigService {
  constructor(private readonly configPath: string) {}

  async getConfig(): Promise<OpenClawConfigSnapshot> {
    const loaded = await readConfigDocumentFromPath(this.configPath)

    return {
      configPath: this.configPath,
      raw: loaded.raw,
      restartRequired: true,
      values: normalizeConfigValues(loaded.document),
    }
  }

  async updateConfig(
    input: Partial<OpenClawConfigValues>,
  ): Promise<OpenClawConfigSnapshot> {
    const loaded = await readConfigDocumentFromPath(this.configPath)
    const values = mergeConfigValues(normalizeConfigValues(loaded.document), input)
    const nextDocument = applyConfigValues(loaded.document, values)
    const raw = serializeConfig(nextDocument)

    await mkdir(dirname(this.configPath), { recursive: true })
    await writeFile(this.configPath, raw, 'utf8')

    return {
      configPath: this.configPath,
      raw,
      restartRequired: true,
      values,
    }
  }
}

export function resolveOpenClawConfigPath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = env.OPENCLAW_CONFIG_PATH?.trim()

  if (explicit) {
    return resolve(explicit)
  }

  for (const candidate of DEFAULT_CONFIG_PATH_CANDIDATES) {
    const absoluteCandidate = resolve(process.cwd(), candidate)

    if (existsSync(absoluteCandidate)) {
      return absoluteCandidate
    }
  }

  return resolve(process.cwd(), DEFAULT_CONFIG_PATH_CANDIDATES[0]!)
}

function applyConfigValues(
  current: OpenClawConfigDocument,
  values: OpenClawConfigValues,
): OpenClawConfigDocument {
  const currentAgents = asRecord(current.agents)
  const currentAgentDefaults = asRecord(currentAgents.defaults)
  const currentGateway = asRecord(current.gateway)
  const currentControlUi = asRecord(currentGateway.controlUi)

  return {
    ...current,
    agents: {
      ...currentAgents,
      defaults: {
        ...currentAgentDefaults,
        workspace: values.agentsWorkspace,
      },
    },
    gateway: {
      ...currentGateway,
      controlUi: {
        ...currentControlUi,
        allowedOrigins: values.controlUiAllowedOrigins,
      },
      mode: values.gatewayMode,
    },
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function mergeConfigValues(
  current: OpenClawConfigValues,
  input: Partial<OpenClawConfigValues>,
): OpenClawConfigValues {
  const nextWorkspace =
    typeof input.agentsWorkspace === 'string' && input.agentsWorkspace.trim()
      ? input.agentsWorkspace.trim()
      : current.agentsWorkspace
  const nextGatewayMode =
    typeof input.gatewayMode === 'string' && input.gatewayMode.trim()
      ? input.gatewayMode.trim()
      : current.gatewayMode
  const nextOrigins =
    Array.isArray(input.controlUiAllowedOrigins)
      ? sanitizeAllowedOrigins(input.controlUiAllowedOrigins)
      : current.controlUiAllowedOrigins

  return {
    agentsWorkspace: nextWorkspace,
    controlUiAllowedOrigins: nextOrigins,
    gatewayMode: nextGatewayMode,
  }
}

function normalizeConfigValues(
  document: OpenClawConfigDocument,
): OpenClawConfigValues {
  const agents = asRecord(document.agents)
  const agentDefaults = asRecord(agents.defaults)
  const gateway = asRecord(document.gateway)
  const controlUi = asRecord(gateway.controlUi)

  return {
    agentsWorkspace:
      typeof agentDefaults.workspace === 'string' &&
      agentDefaults.workspace.trim()
        ? agentDefaults.workspace.trim()
        : DEFAULT_WORKSPACE,
    controlUiAllowedOrigins: sanitizeAllowedOrigins(controlUi.allowedOrigins),
    gatewayMode:
      typeof gateway.mode === 'string' && gateway.mode.trim()
        ? gateway.mode.trim()
        : DEFAULT_GATEWAY_MODE,
  }
}

function sanitizeAllowedOrigins(value: unknown): string[] {
  const normalized = Array.isArray(value)
    ? value
        .filter((origin): origin is string => typeof origin === 'string')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : []

  return normalized.length > 0
    ? Array.from(new Set(normalized))
    : [...DEFAULT_ALLOWED_ORIGINS]
}

function serializeConfig(document: OpenClawConfigDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

async function readConfigDocumentFromPath(
  configPath: string,
): Promise<LoadedConfigDocument> {
  try {
    const raw = await readFile(configPath, 'utf8')
    const parsed = JSON5.parse(raw) as unknown

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('OpenClaw config must be an object')
    }

    return {
      document: parsed as OpenClawConfigDocument,
      raw,
    }
  } catch (error) {
    if (isMissingFileError(error)) {
      const document = applyConfigValues({}, {
        agentsWorkspace: DEFAULT_WORKSPACE,
        controlUiAllowedOrigins: [...DEFAULT_ALLOWED_ORIGINS],
        gatewayMode: DEFAULT_GATEWAY_MODE,
      })

      return {
        document,
        raw: serializeConfig(document),
      }
    }

    throw new Error(
      `Failed to read OpenClaw config: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

function isMissingFileError(error: unknown): error is NodeJS.ErrnoException {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT',
  )
}
