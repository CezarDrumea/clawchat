import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

export const MAX_SESSION_ATTACHMENTS = 5
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_SESSION_ATTACHMENT_BYTES = 100 * 1024 * 1024

const ATTACHMENT_CONTEXT_END = '<<END_CLAWCHAT_ATTACHMENT_CONTEXT>>'
const ATTACHMENT_CONTEXT_START = '<<CLAWCHAT_ATTACHMENT_CONTEXT>>'
const DEFAULT_WORKSPACE_ROOT_CANDIDATES = [
  'openclaw/workspace',
  '../openclaw/workspace',
]
const MANIFEST_FILE_NAME = '.clawchat-attachments.json'
const UPLOADS_DIRECTORY_NAME = 'uploads'

export interface SessionAttachment {
  id: string
  mimeType: string
  name: string
  sizeBytes: number
  uploadedAt: string
  workspacePath: string
}

export interface SessionAttachmentListResult {
  attachments: SessionAttachment[]
  sessionKey: string
}

export interface SessionAttachmentRemoveResult extends SessionAttachmentListResult {
  removedAttachmentId?: string
}

export interface SessionAttachmentUpload {
  buffer: Buffer
  mimeType: string
  name: string
}

export interface SessionAttachmentUploadResult extends SessionAttachmentListResult {
  added: SessionAttachment[]
}

interface SessionAttachmentManifest {
  attachments: SessionAttachment[]
  sessionKey: string
}

interface SessionPaths {
  directoryPath: string
  manifestPath: string
  sessionDirectoryName: string
}

export class SessionAttachmentStore {
  constructor(private readonly workspaceRoot: string) {}

  async listAttachments(sessionKey: string): Promise<SessionAttachment[]> {
    const manifest = await readManifest(this.getSessionPaths(sessionKey))
    return manifest.attachments
  }

  async removeAttachment(
    sessionKey: string,
    attachmentId: string,
  ): Promise<SessionAttachmentRemoveResult> {
    const normalizedAttachmentId = attachmentId.trim()

    if (!normalizedAttachmentId) {
      throw new Error('attachmentId is required')
    }

    const sessionPaths = this.getSessionPaths(sessionKey)
    const manifest = await readManifest(sessionPaths)
    const removedAttachment = manifest.attachments.find(
      (attachment) => attachment.id === normalizedAttachmentId,
    )

    if (!removedAttachment) {
      return {
        attachments: manifest.attachments,
        sessionKey,
      }
    }

    const nextAttachments = manifest.attachments.filter(
      (attachment) => attachment.id !== normalizedAttachmentId,
    )

    await rm(resolve(this.workspaceRoot, removedAttachment.workspacePath), {
      force: true,
    })
    await writeManifest(sessionPaths, {
      attachments: nextAttachments,
      sessionKey,
    })

    return {
      attachments: nextAttachments,
      removedAttachmentId: normalizedAttachmentId,
      sessionKey,
    }
  }

  async saveAttachments(
    sessionKey: string,
    uploads: SessionAttachmentUpload[],
  ): Promise<SessionAttachmentUploadResult> {
    if (uploads.length === 0) {
      throw new Error('At least one file is required')
    }

    const sessionPaths = this.getSessionPaths(sessionKey)
    const manifest = await readManifest(sessionPaths)
    validateUploads(manifest.attachments, uploads)

    await mkdir(sessionPaths.directoryPath, { recursive: true })

    const added: SessionAttachment[] = []
    const createdFilePaths: string[] = []

    try {
      for (const upload of uploads) {
        const id = randomUUID()
        const sanitizedName = sanitizeFileName(upload.name)
        const storedFileName = `${id}-${sanitizedName}`
        const workspacePath = toWorkspacePath(
          sessionPaths.sessionDirectoryName,
          storedFileName,
        )
        const absoluteFilePath = resolve(this.workspaceRoot, workspacePath)
        const nextAttachment: SessionAttachment = {
          id,
          mimeType: normalizeMimeType(upload.mimeType),
          name: basename(upload.name.trim()) || sanitizedName,
          sizeBytes: upload.buffer.byteLength,
          uploadedAt: new Date().toISOString(),
          workspacePath,
        }

        await writeFile(absoluteFilePath, upload.buffer)
        createdFilePaths.push(absoluteFilePath)
        added.push(nextAttachment)
      }

      const attachments = [...manifest.attachments, ...added]
      await writeManifest(sessionPaths, {
        attachments,
        sessionKey,
      })

      return {
        added,
        attachments,
        sessionKey,
      }
    } catch (error) {
      await Promise.allSettled(
        createdFilePaths.map((filePath) => rm(filePath, { force: true })),
      )
      throw error
    }
  }

  private getSessionPaths(sessionKey: string): SessionPaths {
    const sessionDirectoryName = toSessionDirectoryName(sessionKey)
    const directoryPath = resolve(
      this.workspaceRoot,
      UPLOADS_DIRECTORY_NAME,
      sessionDirectoryName,
    )

    return {
      directoryPath,
      manifestPath: join(directoryPath, MANIFEST_FILE_NAME),
      sessionDirectoryName,
    }
  }
}

export function buildAttachmentContext(attachments: SessionAttachment[]): string {
  if (attachments.length === 0) {
    return ''
  }

  const lines = attachments.map(
    (attachment, index) =>
      `${index + 1}. ${attachment.name} (${attachment.mimeType}, ${formatBytes(
        attachment.sizeBytes,
      )}) -> ${attachment.workspacePath}`,
  )

  return [
    ATTACHMENT_CONTEXT_START,
    'The following files are available inside the workspace for this chat session.',
    'Use them when they are relevant to the task.',
    ...lines,
    ATTACHMENT_CONTEXT_END,
  ].join('\n')
}

export function injectAttachmentContext(
  text: string,
  attachments: SessionAttachment[],
): string {
  const normalizedText = text.trim()
  const attachmentContext = buildAttachmentContext(attachments)

  if (!attachmentContext) {
    return normalizedText
  }

  return `${attachmentContext}\n\n${normalizedText}`
}

export function resolveOpenClawWorkspaceRoot(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = env.OPENCLAW_WORKSPACE_ROOT?.trim()

  if (explicit) {
    return resolve(explicit)
  }

  for (const candidate of DEFAULT_WORKSPACE_ROOT_CANDIDATES) {
    const absoluteCandidate = resolve(process.cwd(), candidate)

    if (existsSync(absoluteCandidate)) {
      return absoluteCandidate
    }
  }

  return resolve(process.cwd(), DEFAULT_WORKSPACE_ROOT_CANDIDATES[0]!)
}

export function stripInjectedAttachmentContext(text: string): string {
  return extractInjectedAttachmentMessage(text).text
}

export function extractInjectedAttachmentMessage(text: string): {
  attachments: SessionAttachment[]
  text: string
} {
  const startIndex = text.indexOf(ATTACHMENT_CONTEXT_START)

  if (startIndex === -1) {
    return {
      attachments: [],
      text: text.trim(),
    }
  }

  const endIndex = text.indexOf(ATTACHMENT_CONTEXT_END, startIndex)

  if (endIndex === -1) {
    return {
      attachments: [],
      text: text.trim(),
    }
  }

  const attachmentContext = text.slice(
    startIndex + ATTACHMENT_CONTEXT_START.length,
    endIndex,
  )
  const withoutContext = `${text.slice(0, startIndex)}${text.slice(
    endIndex + ATTACHMENT_CONTEXT_END.length,
  )}`.trim()

  return {
    attachments: parseAttachmentContext(attachmentContext),
    text: withoutContext || text.trim(),
  }
}

async function readManifest(
  sessionPaths: SessionPaths,
): Promise<SessionAttachmentManifest> {
  try {
    const raw = await readFile(sessionPaths.manifestPath, 'utf8')
    const parsed = JSON.parse(raw) as unknown

    if (!isManifest(parsed)) {
      throw new Error('Attachment manifest must be an object')
    }

    return {
      attachments: parsed.attachments,
      sessionKey: parsed.sessionKey,
    }
  } catch (error) {
    if (isMissingFileError(error)) {
      return {
        attachments: [],
        sessionKey: sessionPaths.sessionDirectoryName,
      }
    }

    throw new Error(
      `Failed to read session attachments: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

function isManifest(value: unknown): value is SessionAttachmentManifest {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'sessionKey' in value &&
      typeof value.sessionKey === 'string' &&
      'attachments' in value &&
      Array.isArray(value.attachments) &&
      value.attachments.every(isSessionAttachment),
  )
}

function isSessionAttachment(value: unknown): value is SessionAttachment {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'id' in value &&
      typeof value.id === 'string' &&
      'mimeType' in value &&
      typeof value.mimeType === 'string' &&
      'name' in value &&
      typeof value.name === 'string' &&
      'sizeBytes' in value &&
      typeof value.sizeBytes === 'number' &&
      'uploadedAt' in value &&
      typeof value.uploadedAt === 'string' &&
      'workspacePath' in value &&
      typeof value.workspacePath === 'string',
  )
}

function validateUploads(
  currentAttachments: SessionAttachment[],
  uploads: SessionAttachmentUpload[],
): void {
  if (currentAttachments.length + uploads.length > MAX_SESSION_ATTACHMENTS) {
    throw new Error(`A session can keep at most ${MAX_SESSION_ATTACHMENTS} files`)
  }

  const currentBytes = currentAttachments.reduce(
    (total, attachment) => total + attachment.sizeBytes,
    0,
  )
  const uploadBytes = uploads.reduce(
    (total, upload) => total + upload.buffer.byteLength,
    0,
  )

  if (currentBytes + uploadBytes > MAX_SESSION_ATTACHMENT_BYTES) {
    throw new Error('Total active attachment size exceeds 100 MB')
  }

  for (const upload of uploads) {
    if (upload.buffer.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`File "${upload.name}" exceeds the 25 MB file limit`)
    }
  }
}

async function writeManifest(
  sessionPaths: SessionPaths,
  manifest: SessionAttachmentManifest,
): Promise<void> {
  await mkdir(sessionPaths.directoryPath, { recursive: true })
  await writeFile(
    sessionPaths.manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  )
}

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`
  }

  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

function parseAttachmentContext(context: string): SessionAttachment[] {
  return context
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^\d+\.\s+/.test(line))
    .map(parseAttachmentContextLine)
    .filter((attachment): attachment is SessionAttachment => Boolean(attachment))
}

function parseAttachmentContextLine(line: string): SessionAttachment | null {
  const match =
    /^\d+\.\s+(.+?)\s+\((.+?),\s+(.+?)\)\s+->\s+(.+)$/.exec(line)

  if (!match) {
    return null
  }

  const [, name, mimeType, sizeLabel, workspacePath] = match

  return {
    id: workspacePath.trim(),
    mimeType: mimeType.trim(),
    name: name.trim(),
    sizeBytes: parseFormattedBytes(sizeLabel.trim()),
    uploadedAt: '',
    workspacePath: workspacePath.trim(),
  }
}

function parseFormattedBytes(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(B|KB|MB)$/.exec(value)

  if (!match) {
    return 0
  }

  const amount = Number.parseFloat(match[1] ?? '0')
  const unit = match[2]

  if (!Number.isFinite(amount)) {
    return 0
  }

  if (unit === 'KB') {
    return Math.round(amount * 1024)
  }

  if (unit === 'MB') {
    return Math.round(amount * 1024 * 1024)
  }

  return Math.round(amount)
}

function normalizeMimeType(value: string): string {
  const normalized = value.trim()
  return normalized || 'application/octet-stream'
}

function sanitizeFileName(name: string): string {
  const normalizedBaseName = basename(name.trim())
  const sanitized = normalizedBaseName
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)

  return sanitized || 'file'
}

function toSessionDirectoryName(sessionKey: string): string {
  const normalized = sessionKey.trim()
  const sanitized = normalized
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)

  if (sanitized && sanitized === normalized) {
    return sanitized
  }

  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 10)
  return sanitized ? `${sanitized}-${hash}` : `session-${hash}`
}

function toWorkspacePath(
  sessionDirectoryName: string,
  storedFileName: string,
): string {
  return `${UPLOADS_DIRECTORY_NAME}/${sessionDirectoryName}/${storedFileName}`
}

function isMissingFileError(error: unknown): error is NodeJS.ErrnoException {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT',
  )
}
