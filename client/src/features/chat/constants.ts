import type { OpenClawConfigValues } from '../../types/index.ts'

export const SESSION_KEY = 'main'
export const MAX_SESSION_ATTACHMENTS = 5

export const STARTER_PROMPTS = [
  'Summarize the current repo architecture in plain English.',
  'List the next implementation risks before the packaging step.',
  'Explain the last commit and what still deserves testing.',
]

export const DEFAULT_CONFIG_VALUES: OpenClawConfigValues = {
  agentsWorkspace: '~/.openclaw/workspace',
  controlUiAllowedOrigins: [
    'http://localhost:18789',
    'http://127.0.0.1:18789',
  ],
  gatewayMode: 'local',
}
