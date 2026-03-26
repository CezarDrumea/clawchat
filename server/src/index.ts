import { readGatewayConfig, readServerConfig } from './config/env.js'
import { OpenClawConfigService } from './config/openclaw-config.js'
import { GatewayClient } from './gateway/gateway-client.js'
import { startHttpServer } from './routes/http-server.js'
import { ChatService } from './sessions/chat-service.js'
import { SessionAttachmentStore } from './sessions/session-attachment-store.js'
import { StreamBroker } from './sse/stream-broker.js'

async function main(): Promise<void> {
  const gatewayConfig = readGatewayConfig()
  const serverConfig = readServerConfig()

  const gatewayClient = new GatewayClient(gatewayConfig)
  const openClawConfigService = new OpenClawConfigService(
    serverConfig.openclawConfigPath,
  )
  const sessionAttachmentStore = new SessionAttachmentStore(
    serverConfig.openclawWorkspaceRoot,
  )
  const streamBroker = new StreamBroker()
  const chatService = new ChatService(
    gatewayClient,
    sessionAttachmentStore,
    streamBroker,
    serverConfig.defaultSessionKey,
  )

  chatService.start()
  await gatewayClient.start()

  const httpServer = await startHttpServer({
    chatService,
    defaultSessionKey: serverConfig.defaultSessionKey,
    openClawConfigService,
    port: serverConfig.port,
    streamBroker,
  })

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[${new Date().toISOString()}] [server] Received ${signal}`)
    gatewayClient.stop()
    chatService.stop()
    streamBroker.close()
    await httpServer.close()
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT')
  })

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM')
  })
}

void main().catch((error) => {
  console.error(
    `[${new Date().toISOString()}] [server] Startup failed: ${
      error instanceof Error ? error.message : String(error)
    }`,
  )
  process.exitCode = 1
})
