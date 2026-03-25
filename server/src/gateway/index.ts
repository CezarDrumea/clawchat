import { readGatewayConfig } from '../config/env.js'
import { GatewayClient } from './gateway-client.js'

async function main(): Promise<void> {
  const client = new GatewayClient(readGatewayConfig())

  process.on('SIGINT', () => {
    console.log(`[${new Date().toISOString()}] [client] Received SIGINT`)
    client.stop()
  })

  process.on('SIGTERM', () => {
    console.log(`[${new Date().toISOString()}] [client] Received SIGTERM`)
    client.stop()
  })

  await client.start()
}

void main().catch((error) => {
  console.error(
    `[${new Date().toISOString()}] [client] Startup failed: ${
      error instanceof Error ? error.message : String(error)
    }`,
  )
  process.exitCode = 1
})
