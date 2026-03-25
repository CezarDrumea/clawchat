import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type JsonWebKey,
} from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface DeviceIdentity {
  id: string
  publicKey: string
  privateKeyPem: string
}

export interface PersistedDeviceAuth {
  deviceToken?: string
  issuedAtMs?: number
  role?: string
  scopes?: string[]
}

export interface GatewayClientState {
  version: 1
  device: DeviceIdentity
  auth?: PersistedDeviceAuth
}

export interface EnsuredGatewayClientState {
  created: boolean
  filePath: string
  state: GatewayClientState
}

const STATE_VERSION = 1 as const

export class GatewayClientStateStore {
  constructor(private readonly filePath: string) {}

  get path(): string {
    return this.filePath
  }

  async ensureState(): Promise<EnsuredGatewayClientState> {
    try {
      const state = await this.readState()
      return {
        created: false,
        filePath: this.filePath,
        state,
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        throw error
      }
    }

    const state: GatewayClientState = {
      version: STATE_VERSION,
      device: generateDeviceIdentity(),
    }

    await this.writeState(state)

    return {
      created: true,
      filePath: this.filePath,
      state,
    }
  }

  async saveDeviceAuth(auth?: PersistedDeviceAuth): Promise<GatewayClientState> {
    const ensured = await this.ensureState()
    const nextState: GatewayClientState = {
      ...ensured.state,
      auth,
    }

    await this.writeState(nextState)
    return nextState
  }

  private async readState(): Promise<GatewayClientState> {
    const raw = await readFile(this.filePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown

    validateGatewayClientState(parsed)
    return parsed
  }

  private async writeState(state: GatewayClientState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(this.filePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  }
}

export function generateDeviceIdentity(): DeviceIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicJwk = publicKey.export({ format: 'jwk' }) as JsonWebKey
  const publicKeyBytes = decodeBase64Url(publicJwk.x, 'publicKey')
  const privateKeyPem = privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  })

  return {
    id: createHash('sha256').update(publicKeyBytes).digest('hex'),
    publicKey: publicKeyBytes.toString('base64url'),
    privateKeyPem: privateKeyPem.toString(),
  }
}

export function validateDeviceIdentity(identity: DeviceIdentity): void {
  if (!identity.id || !identity.publicKey || !identity.privateKeyPem) {
    throw new Error('Persisted device identity is incomplete')
  }

  const privateKey = createPrivateKey(identity.privateKeyPem)
  const publicKey = createPublicKey(privateKey)
  const publicJwk = publicKey.export({ format: 'jwk' }) as JsonWebKey
  const publicKeyBytes = decodeBase64Url(publicJwk.x, 'publicKey')
  const derivedPublicKey = publicKeyBytes.toString('base64url')
  const derivedDeviceId = createHash('sha256')
    .update(publicKeyBytes)
    .digest('hex')

  if (identity.publicKey !== derivedPublicKey) {
    throw new Error('Persisted device identity publicKey does not match private key')
  }

  if (identity.id !== derivedDeviceId) {
    throw new Error('Persisted device identity id does not match private key')
  }
}

function validateGatewayClientState(
  value: unknown,
): asserts value is GatewayClientState {
  if (!isRecord(value)) {
    throw new Error('Gateway client state must be an object')
  }

  if (value.version !== STATE_VERSION) {
    throw new Error(`Unsupported gateway client state version: ${String(value.version)}`)
  }

  if (!isRecord(value.device)) {
    throw new Error('Gateway client state is missing device identity')
  }

  const device: DeviceIdentity = {
    id: assertString(value.device.id, 'device.id'),
    publicKey: assertString(value.device.publicKey, 'device.publicKey'),
    privateKeyPem: assertString(value.device.privateKeyPem, 'device.privateKeyPem'),
  }

  validateDeviceIdentity(device)

  if (value.auth !== undefined) {
    if (!isRecord(value.auth)) {
      throw new Error('Gateway client auth state must be an object')
    }

    if (value.auth.deviceToken !== undefined) {
      assertString(value.auth.deviceToken, 'auth.deviceToken')
    }

    if (value.auth.role !== undefined) {
      assertString(value.auth.role, 'auth.role')
    }

    if (value.auth.issuedAtMs !== undefined && !Number.isInteger(value.auth.issuedAtMs)) {
      throw new Error('auth.issuedAtMs must be an integer')
    }

    if (
      value.auth.scopes !== undefined &&
      (!Array.isArray(value.auth.scopes) ||
        value.auth.scopes.some((scope) => typeof scope !== 'string' || scope.length === 0))
    ) {
      throw new Error('auth.scopes must be an array of strings')
    }
  }
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`)
  }

  return value
}

function decodeBase64Url(
  value: string | undefined,
  label: string,
): Buffer {
  if (!value) {
    throw new Error(`${label} is missing`)
  }

  return Buffer.from(value, 'base64url')
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT',
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
