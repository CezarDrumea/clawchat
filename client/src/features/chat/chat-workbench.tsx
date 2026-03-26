import {
  startTransition,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react'

import { ChatComposer } from '../../components/chat/chat-composer.tsx'
import { ChatHeader } from '../../components/chat/chat-header.tsx'
import { SettingsDrawer } from '../../components/chat/settings-drawer.tsx'
import { ChatTranscript } from '../../components/chat/chat-transcript.tsx'
import {
  abortChatSession,
  removeChatAttachment,
  sendChatMessage,
  uploadChatAttachments,
} from '../../lib/api/chat.ts'
import {
  getOpenClawConfig,
  updateOpenClawConfig,
} from '../../lib/api/openclaw.ts'
import type {
  AssistantAbortedEvent,
  AssistantDeltaEvent,
  AssistantErrorEvent,
  AssistantFinalEvent,
  AssistantStartedEvent,
  ChatConnectionState,
  ChatMessage,
  ChatSnapshot,
  OpenClawConfigSnapshot,
  OpenClawConfigValues,
  ResolvedTheme,
  SessionAttachment,
  ThemePreference,
} from '../../types/index.ts'
import {
  DEFAULT_CONFIG_VALUES,
  MAX_SESSION_ATTACHMENTS,
  SESSION_KEY,
} from './constants.ts'
import {
  mergeMessages,
  parseEvent,
  renderConfigPreview,
} from './utils.tsx'

interface ChatWorkbenchProps {
  preference: ThemePreference
  resolvedTheme: ResolvedTheme
  setPreference: (nextPreference: ThemePreference) => void
}

export function ChatWorkbench({
  preference,
  resolvedTheme,
  setPreference,
}: ChatWorkbenchProps) {
  const [connectionState, setConnectionState] =
    useState<ChatConnectionState>('connecting')
  const [activeRunIds, setActiveRunIds] = useState<string[]>([])
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isAborting, setIsAborting] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [attachments, setAttachments] = useState<SessionAttachment[]>([])
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [configForm, setConfigForm] =
    useState<OpenClawConfigValues>(DEFAULT_CONFIG_VALUES)
  const [configPath, setConfigPath] = useState('Loading OpenClaw config…')
  const [configError, setConfigError] = useState<string | null>(null)
  const [configNotice, setConfigNotice] = useState<string | null>(null)
  const [isConfigLoading, setIsConfigLoading] = useState(false)
  const [isConfigSaving, setIsConfigSaving] = useState(false)
  const [isUploadingAttachments, setIsUploadingAttachments] = useState(false)
  const [removingAttachmentIds, setRemovingAttachmentIds] = useState<string[]>(
    [],
  )
  const deferredMessages = useDeferredValue(messages)
  const attachmentInputRef = useRef<HTMLInputElement | null>(null)
  const configLoadPromiseRef = useRef<Promise<boolean> | null>(null)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const hasActiveRun = activeRunIds.length > 0
  const configPreview = renderConfigPreview(configForm)

  const applySnapshot = useEffectEvent((snapshot: ChatSnapshot) => {
    startTransition(() => {
      setActiveRunIds(snapshot.activeRunIds)
      setAttachments(snapshot.attachments ?? [])
      setConnectionState(snapshot.gatewayConnected ? 'live' : 'offline')
      setMessages(snapshot.messages)
    })
  })

  const applyStarted = useEffectEvent((event: AssistantStartedEvent) => {
    startTransition(() => {
      setActiveRunIds((currentRunIds) =>
        currentRunIds.includes(event.runId)
          ? currentRunIds
          : [...currentRunIds, event.runId],
      )
      setMessages((currentMessages) =>
        mergeMessages(currentMessages, [
          ...(event.userMessage ? [event.userMessage] : []),
          event.assistantMessage,
        ]),
      )
    })
  })

  const applyDelta = useEffectEvent((event: AssistantDeltaEvent) => {
    startTransition(() => {
      setMessages((currentMessages) =>
        currentMessages.map((message) =>
          message.id === event.messageId || message.runId === event.runId
            ? {
                ...message,
                runId: event.runId,
                status: 'streaming',
                text: event.text,
              }
            : message,
        ),
      )
    })
  })

  const applyTerminal = useEffectEvent(
    (
      event:
        | AssistantAbortedEvent
        | AssistantErrorEvent
        | AssistantFinalEvent,
      status: ChatMessage['status'],
    ) => {
      startTransition(() => {
        setActiveRunIds((currentRunIds) =>
          currentRunIds.filter((runId) => runId !== event.runId),
        )
        setMessages((currentMessages) =>
          currentMessages.map((message) =>
            message.id === event.messageId || message.runId === event.runId
              ? {
                  ...message,
                  runId: event.runId,
                  status,
                  text: event.text,
                }
              : message,
          ),
        )
      })
    },
  )

  useEffect(() => {
    if (!isSettingsOpen) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsSettingsOpen(false)
      }
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isSettingsOpen])

  useEffect(() => {
    const stream = new EventSource(
      `/api/chat/stream?sessionKey=${encodeURIComponent(SESSION_KEY)}`,
    )

    const listeners = [
      [
        'snapshot',
        (event: MessageEvent) => applySnapshot(parseEvent<ChatSnapshot>(event)),
      ],
      [
        'assistant.started',
        (event: MessageEvent) =>
          applyStarted(parseEvent<AssistantStartedEvent>(event)),
      ],
      [
        'assistant.delta',
        (event: MessageEvent) =>
          applyDelta(parseEvent<AssistantDeltaEvent>(event)),
      ],
      [
        'assistant.final',
        (event: MessageEvent) =>
          applyTerminal(parseEvent<AssistantFinalEvent>(event), 'complete'),
      ],
      [
        'assistant.error',
        (event: MessageEvent) => {
          const payload = parseEvent<AssistantErrorEvent>(event)
          setErrorMessage(payload.errorMessage)
          applyTerminal(payload, 'error')
        },
      ],
      [
        'assistant.aborted',
        (event: MessageEvent) =>
          applyTerminal(parseEvent<AssistantAbortedEvent>(event), 'aborted'),
      ],
    ] as const

    for (const [eventName, listener] of listeners) {
      stream.addEventListener(eventName, listener)
    }

    stream.onopen = () => {
      startTransition(() => {
        setConnectionState('live')
      })
    }

    stream.onerror = () => {
      startTransition(() => {
        setConnectionState('offline')
      })
    }

    return () => {
      for (const [eventName, listener] of listeners) {
        stream.removeEventListener(eventName, listener)
      }

      stream.close()
    }
  }, [])

  useEffect(() => {
    const transcript = transcriptRef.current

    if (!transcript) {
      return
    }

    transcript.scrollTo({
      behavior: 'smooth',
      top: transcript.scrollHeight,
    })
  }, [deferredMessages])

  function applyConfigSnapshot(snapshot: OpenClawConfigSnapshot) {
    setConfigForm(snapshot.values)
    setConfigPath(snapshot.configPath)
  }

  async function loadConfig(options?: { announce?: boolean }): Promise<boolean> {
    if (configLoadPromiseRef.current) {
      return configLoadPromiseRef.current
    }

    const request = (async () => {
      setIsConfigLoading(true)
      setConfigError(null)

      try {
        const snapshot = await getOpenClawConfig()
        applyConfigSnapshot(snapshot)
        if (options?.announce) {
          setConfigNotice('Reloaded config from disk.')
        }
        return true
      } catch (error) {
        setConfigError(
          error instanceof Error ? error.message : 'Config load failed',
        )
        return false
      } finally {
        setIsConfigLoading(false)
        configLoadPromiseRef.current = null
      }
    })()

    configLoadPromiseRef.current = request
    return request
  }

  function openSettingsDrawer() {
    setIsSettingsOpen(true)
    setConfigNotice(null)
    void loadConfig()
  }

  async function handleAttachmentInput(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''

    if (files.length === 0 || isUploadingAttachments) {
      return
    }

    if (attachments.length >= MAX_SESSION_ATTACHMENTS) {
      setAttachmentError(
        `You can keep up to ${MAX_SESSION_ATTACHMENTS} files per session.`,
      )
      return
    }

    if (attachments.length + files.length > MAX_SESSION_ATTACHMENTS) {
      setAttachmentError(
        `This session already has ${attachments.length} files. Remove one before adding more.`,
      )
      return
    }

    setAttachmentError(null)
    setIsUploadingAttachments(true)

    try {
      const response = await uploadChatAttachments({
        files,
        sessionKey: SESSION_KEY,
      })
      setAttachments(response.attachments)
    } catch (error) {
      setAttachmentError(
        error instanceof Error ? error.message : 'Attachment upload failed',
      )
    } finally {
      setIsUploadingAttachments(false)
    }
  }

  function handleComposerKeyDown(
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
  ): void {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing ||
      !draft.trim() ||
      isSending ||
      isAborting ||
      hasActiveRun
    ) {
      return
    }

    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const text = draft.trim()

    if (!text || isSending || hasActiveRun) {
      return
    }

    setIsSending(true)
    setErrorMessage(null)
    setDraft('')

    try {
      const response = await sendChatMessage({
        sessionKey: SESSION_KEY,
        text,
      })

      startTransition(() => {
        setActiveRunIds((currentRunIds) =>
          currentRunIds.includes(response.runId)
            ? currentRunIds
            : [...currentRunIds, response.runId],
        )
        setMessages((currentMessages) =>
          mergeMessages(currentMessages, [
            response.userMessage,
            response.assistantMessage,
          ]),
        )
      })
    } catch (error) {
      setDraft(text)
      setErrorMessage(
        error instanceof Error ? error.message : 'Message send failed',
      )
    } finally {
      setIsSending(false)
    }
  }

  async function handleRemoveAttachment(attachmentId: string): Promise<void> {
    if (removingAttachmentIds.includes(attachmentId)) {
      return
    }

    setAttachmentError(null)
    setRemovingAttachmentIds((currentIds) => [...currentIds, attachmentId])

    try {
      const response = await removeChatAttachment({
        attachmentId,
        sessionKey: SESSION_KEY,
      })
      setAttachments(response.attachments)
    } catch (error) {
      setAttachmentError(
        error instanceof Error ? error.message : 'Attachment remove failed',
      )
    } finally {
      setRemovingAttachmentIds((currentIds) =>
        currentIds.filter((currentId) => currentId !== attachmentId),
      )
    }
  }

  async function handleAbort() {
    if (!hasActiveRun || isAborting) {
      return
    }

    setIsAborting(true)
    setErrorMessage(null)

    try {
      await abortChatSession({
        sessionKey: SESSION_KEY,
      })
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Abort failed')
    } finally {
      setIsAborting(false)
    }
  }

  async function handleReloadConfig() {
    configLoadPromiseRef.current = null
    setConfigNotice(null)
    await loadConfig({ announce: true })
  }

  function handleResetConfig() {
    setConfigForm(DEFAULT_CONFIG_VALUES)
    setConfigNotice(null)
    setConfigError(null)
  }

  async function handleSaveConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setIsConfigSaving(true)
    setConfigError(null)
    setConfigNotice(null)

    try {
      const snapshot = await updateOpenClawConfig(configForm)
      applyConfigSnapshot(snapshot)
      setConfigNotice('OpenClaw config saved. Restart the gateway to apply it.')
    } catch (error) {
      setConfigError(
        error instanceof Error ? error.message : 'Config save failed',
      )
    } finally {
      setIsConfigSaving(false)
    }
  }

  return (
    <section className="relative mx-auto h-[100svh] max-w-[1540px] overflow-x-hidden px-4 py-4 sm:px-5 sm:py-5 lg:px-6 lg:py-6">
      <section className="relative h-full overflow-hidden rounded-[38px] border border-white/55 bg-white/60 shadow-[0_40px_90px_rgba(117,136,207,0.22)] backdrop-blur-2xl dark:border-white/10 dark:bg-white/6 dark:shadow-[0_35px_80px_rgba(3,8,20,0.55)]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_15%,rgba(161,186,255,0.26),transparent_25%),radial-gradient(circle_at_85%_14%,rgba(255,219,154,0.22),transparent_24%),radial-gradient(circle_at_50%_100%,rgba(138,168,255,0.18),transparent_28%)] dark:bg-[radial-gradient(circle_at_20%_10%,rgba(105,135,255,0.18),transparent_22%),radial-gradient(circle_at_86%_12%,rgba(139,92,246,0.16),transparent_24%),radial-gradient(circle_at_50%_100%,rgba(53,72,124,0.22),transparent_28%)]" />

        <div className="relative z-20 grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 p-3 sm:gap-4 sm:p-5">
          <ChatHeader
            activeRunCount={activeRunIds.length}
            connectionState={connectionState}
            isSettingsOpen={isSettingsOpen}
            onToggleSettings={() => {
              if (isSettingsOpen) {
                setIsSettingsOpen(false)
                return
              }

              openSettingsDrawer()
            }}
            resolvedThemeLabel={
              resolvedTheme === 'dark' ? 'Dark surface' : 'Light surface'
            }
            sessionKey={SESSION_KEY}
          />

          <ChatTranscript
            messages={messages}
            onQuickPrompt={setDraft}
            transcriptRef={transcriptRef}
          />

          <ChatComposer
            attachmentError={attachmentError}
            attachmentInputRef={attachmentInputRef}
            attachments={attachments}
            draft={draft}
            errorMessage={errorMessage}
            hasActiveRun={hasActiveRun}
            isAborting={isAborting}
            isSending={isSending}
            isUploadingAttachments={isUploadingAttachments}
            onAbort={() => {
              void handleAbort()
            }}
            onAttachmentInput={(event) => {
              void handleAttachmentInput(event)
            }}
            onDraftChange={setDraft}
            onKeyDown={handleComposerKeyDown}
            onRemoveAttachment={(attachmentId) => {
              void handleRemoveAttachment(attachmentId)
            }}
            onSubmit={(event) => {
              void handleSubmit(event)
            }}
            removingAttachmentIds={removingAttachmentIds}
          />
        </div>
      </section>

      <SettingsDrawer
        activeRunCount={activeRunIds.length}
        configError={configError}
        configForm={configForm}
        configNotice={configNotice}
        configPath={configPath}
        configRaw={configPreview}
        connectionState={connectionState}
        isConfigLoading={isConfigLoading}
        isConfigSaving={isConfigSaving}
        isOpen={isSettingsOpen}
        onBackdropClick={() => setIsSettingsOpen(false)}
        onClose={() => setIsSettingsOpen(false)}
        onConfigFormChange={setConfigForm}
        onReloadConfig={handleReloadConfig}
        onResetConfig={handleResetConfig}
        onSaveConfig={(event) => {
          void handleSaveConfig(event)
        }}
        preference={preference}
        resolvedTheme={resolvedTheme}
        sessionKey={SESSION_KEY}
        setPreference={setPreference}
      />
    </section>
  )
}
