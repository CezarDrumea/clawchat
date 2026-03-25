import { createPrivateKey, sign } from 'node:crypto'

import type { DeviceIdentity, PersistedDeviceAuth } from './device-identity.js'

export type SignatureVersion = 'v2' | 'v3'

export interface ConnectAuth {
  bootstrapToken?: string
  deviceToken?: string
  token?: string
}

export interface DeviceChallenge {
  nonce: string
  ts?: number
}

export interface SignaturePayloadInput {
  auth: ConnectAuth
  clientId: string
  clientMode: string
  deviceFamily: string
  deviceId: string
  nonce: string
  platform: string
  role: string
  scopes: string[]
  signedAtMs: number
}

export interface SignedDeviceChallenge {
  id: string
  nonce: string
  publicKey: string
  signature: string
  signedAt: number
}

export function buildSignaturePayload(
  version: SignatureVersion,
  input: SignaturePayloadInput,
): string {
  const token = resolveSigningToken(input.auth) ?? ''
  const scopesCsv = input.scopes.join(',')

  const baseParts = [
    version,
    input.deviceId,
    input.clientId,
    input.clientMode,
    input.role,
    scopesCsv,
    String(input.signedAtMs),
    token,
    input.nonce,
  ]

  if (version === 'v3') {
    baseParts.push(input.platform, input.deviceFamily)
  }

  return baseParts.join('|')
}

export function buildSignedDeviceChallenge(
  identity: DeviceIdentity,
  challenge: DeviceChallenge,
  auth: ConnectAuth,
  metadata: {
    clientId: string
    clientMode: string
    deviceFamily: string
    platform: string
    role: string
    scopes: string[]
  },
  version: SignatureVersion,
): SignedDeviceChallenge {
  const signedAt = challenge.ts ?? Date.now()
  const payload = buildSignaturePayload(version, {
    auth,
    clientId: metadata.clientId,
    clientMode: metadata.clientMode,
    deviceFamily: metadata.deviceFamily,
    deviceId: identity.id,
    nonce: challenge.nonce,
    platform: metadata.platform,
    role: metadata.role,
    scopes: metadata.scopes,
    signedAtMs: signedAt,
  })

  const privateKey = createPrivateKey(identity.privateKeyPem)
  const signature = sign(null, Buffer.from(payload, 'utf8'), privateKey)

  return {
    id: identity.id,
    nonce: challenge.nonce,
    publicKey: identity.publicKey,
    signature: signature.toString('base64url'),
    signedAt,
  }
}

export function resolveConnectAuth(
  gatewayToken: string,
  persistedAuth?: PersistedDeviceAuth,
): ConnectAuth {
  return {
    token: gatewayToken,
    deviceToken: persistedAuth?.deviceToken,
  }
}

export function resolveSigningToken(auth: ConnectAuth): string | null {
  return auth.token ?? auth.deviceToken ?? auth.bootstrapToken ?? null
}
