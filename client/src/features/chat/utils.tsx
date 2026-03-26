import { Fragment, type ReactNode } from 'react'

import type {
  ChatConnectionState,
  ChatMessage,
  OpenClawConfigValues,
  SessionAttachment,
} from '../../types/index.ts'

export function connectionLabel(state: ChatConnectionState): string {
  if (state === 'live') {
    return 'Live'
  }

  if (state === 'connecting') {
    return 'Connecting'
  }

  return 'Offline'
}

export function formatAttachmentSummary(attachments: SessionAttachment[]): string {
  const names = attachments.map((attachment) => attachment.name)

  return attachments.length === 1
    ? names[0]
    : `${attachments.length} files: ${names.slice(0, 2).join(', ')}${
        attachments.length > 2 ? ', …' : ''
      }`
}

export function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`
  }

  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatTime(createdAt: string): string {
  return new Intl.DateTimeFormat([], {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(createdAt))
}

export function mergeMessages(
  currentMessages: ChatMessage[],
  incomingMessages: ChatMessage[],
): ChatMessage[] {
  const nextMessages = [...currentMessages]

  for (const incomingMessage of incomingMessages) {
    const existingIndex = nextMessages.findIndex(
      (message) => message.id === incomingMessage.id,
    )

    if (existingIndex >= 0) {
      nextMessages[existingIndex] = incomingMessage
      continue
    }

    nextMessages.push(incomingMessage)
  }

  return nextMessages
}

export function parseEvent<T>(event: MessageEvent): T {
  return JSON.parse(event.data) as T
}

export function parseOriginsInput(value: string): string[] {
  return value
    .split(/\n|,/)
    .map((origin) => origin.trim())
    .filter(Boolean)
}

export function renderConfigPreview(values: OpenClawConfigValues): string {
  return `${JSON.stringify(
    {
      agents: {
        defaults: {
          workspace: values.agentsWorkspace,
        },
      },
      gateway: {
        mode: values.gatewayMode,
        controlUi: {
          allowedOrigins:
            values.controlUiAllowedOrigins.length > 0
              ? values.controlUiAllowedOrigins
              : [
                  'http://localhost:18789',
                  'http://127.0.0.1:18789',
                ],
        },
      },
    },
    null,
    2,
  )}\n`
}

export function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /\*\*(.+?)\*\*/g
  let lastIndex = 0
  let matchIndex = 0

  for (const match of text.matchAll(pattern)) {
    const matchStart = match.index ?? 0
    const matchText = match[0] ?? ''
    const boldText = match[1] ?? ''

    if (matchStart > lastIndex) {
      nodes.push(text.slice(lastIndex, matchStart))
    }

    nodes.push(
      <strong key={`bold-${matchIndex}`} className="font-semibold">
        {boldText}
      </strong>,
    )

    lastIndex = matchStart + matchText.length
    matchIndex += 1
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }

  return nodes.length > 0 ? nodes : [text]
}

export function renderMessageBlocks(text: string): ReactNode[] {
  const blocks = text.split(/\n{2,}/)

  return blocks.map((block, blockIndex) => {
    const lines = block.split('\n')
    const listItems = lines.map((line) => {
      const match = /^\s*[-*]\s+(.+)$/.exec(line)
      return match?.[1] ?? null
    })

    if (listItems.every(Boolean)) {
      return (
        <ul key={`list-${blockIndex}`} className="list-disc space-y-1 pl-6">
          {listItems.map((item, itemIndex) => (
            <li key={`item-${blockIndex}-${itemIndex}`}>
              {renderInlineMarkdown(item ?? '')}
            </li>
          ))}
        </ul>
      )
    }

    return (
      <p key={`paragraph-${blockIndex}`} className="whitespace-pre-wrap">
        {lines.map((line, lineIndex) => (
          <Fragment key={`line-${blockIndex}-${lineIndex}`}>
            {renderInlineMarkdown(line)}
            {lineIndex < lines.length - 1 ? <br /> : null}
          </Fragment>
        ))}
      </p>
    )
  })
}

export function statusPillClass(status: ChatMessage['status']): string {
  if (status === 'complete') {
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/14 dark:text-emerald-200'
  }

  if (status === 'streaming') {
    return 'bg-amber-50 text-amber-700 dark:bg-amber-500/14 dark:text-amber-200'
  }

  if (status === 'aborted') {
    return 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'
  }

  return 'bg-rose-50 text-rose-700 dark:bg-rose-500/14 dark:text-rose-200'
}
