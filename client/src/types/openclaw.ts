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
