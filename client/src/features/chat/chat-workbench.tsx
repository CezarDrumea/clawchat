import {
  Fragment,
  startTransition,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useDeferredValue,
  useRef,
  useState,
} from 'react'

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
} from './types.ts'

const SESSION_KEY = 'main'
const MAX_SESSION_ATTACHMENTS = 5
const STARTER_PROMPTS = [
  'Summarize the current repo architecture in plain English.',
  'List the next implementation risks before the packaging step.',
  'Explain the last commit and what still deserves testing.',
]
const DEFAULT_CONFIG_VALUES: OpenClawConfigValues = {
  agentsWorkspace: '~/.openclaw/workspace',
  controlUiAllowedOrigins: [
    'http://localhost:18789',
    'http://127.0.0.1:18789',
  ],
  gatewayMode: 'local',
}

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
  const [configRaw, setConfigRaw] = useState(renderConfigPreview(DEFAULT_CONFIG_VALUES))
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
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const configLoadPromiseRef = useRef<Promise<boolean> | null>(null)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const hasActiveRun = activeRunIds.length > 0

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
    setConfigRaw(renderConfigPreview(configForm))
  }, [configForm])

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
    setConfigRaw(snapshot.raw)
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
      setAttachmentError(`You can keep up to ${MAX_SESSION_ATTACHMENTS} files per session.`)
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
      setConfigError(error instanceof Error ? error.message : 'Config save failed')
    } finally {
      setIsConfigSaving(false)
    }
  }

  return (
    <section className="relative mx-auto h-[100svh] max-w-[1540px] overflow-x-hidden px-4 py-4 sm:px-5 sm:py-5 lg:px-6 lg:py-6">
      <section className="relative h-full overflow-hidden rounded-[38px] border border-white/55 bg-white/60 shadow-[0_40px_90px_rgba(117,136,207,0.22)] backdrop-blur-2xl dark:border-white/10 dark:bg-white/6 dark:shadow-[0_35px_80px_rgba(3,8,20,0.55)]">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_15%,rgba(161,186,255,0.26),transparent_25%),radial-gradient(circle_at_85%_14%,rgba(255,219,154,0.22),transparent_24%),radial-gradient(circle_at_50%_100%,rgba(138,168,255,0.18),transparent_28%)] dark:bg-[radial-gradient(circle_at_20%_10%,rgba(105,135,255,0.18),transparent_22%),radial-gradient(circle_at_86%_12%,rgba(139,92,246,0.16),transparent_24%),radial-gradient(circle_at_50%_100%,rgba(53,72,124,0.22),transparent_28%)]" />

          <div className="relative z-20 grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 p-3 sm:gap-4 sm:p-5">
            <header className="shrink-0 rounded-[28px] border border-white/40 bg-white/14 px-4 py-4 backdrop-blur-xl sm:px-6 sm:py-5 dark:border-white/8 dark:bg-white/[0.03]">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex size-12 items-center justify-center overflow-hidden rounded-[18px] border border-slate-950/10 bg-white/70 shadow-[0_18px_45px_rgba(129,146,189,0.28)] dark:border-white/10 dark:bg-white/10 dark:shadow-[0_18px_50px_rgba(0,0,0,0.32)] sm:size-14 sm:rounded-[20px]">
                    <img
                      alt="ClawChat logo"
                      className="size-8 rounded-[14px] object-cover sm:size-9 sm:rounded-[16px]"
                      src="/clawchat.png"
                    />
                  </div>
                  <div>
                    <h1 className="text-2xl font-semibold tracking-[-0.06em] text-slate-950 sm:text-[3.2rem] dark:text-white">
                      ClawChat
                    </h1>
                  </div>
                </div>
                <div className="hidden items-center gap-2 rounded-full border border-white/50 bg-white/70 px-3 py-2 text-xs font-medium uppercase tracking-[0.24em] text-slate-500 shadow-[0_14px_40px_rgba(159,176,219,0.2)] backdrop-blur xl:flex dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                  <StatusDot state={connectionState} />
                  {connectionState === 'live' ? 'Gateway live' : connectionState}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2.5">
                <InfoPill label={`Session ${SESSION_KEY}`} />
                <InfoPill
                  label={
                    hasActiveRun
                      ? `${activeRunIds.length} run active`
                      : 'No active run'
                  }
                />
                <InfoPill label={resolvedTheme === 'dark' ? 'Dark surface' : 'Light surface'} />
                <button
                  type="button"
                  aria-expanded={isSettingsOpen}
                  aria-label={isSettingsOpen ? 'Close settings drawer' : 'Open settings drawer'}
                  className="inline-flex items-center gap-2 rounded-full bg-slate-800 px-4 py-1.5 text-[0.68rem] font-medium uppercase tracking-[0.26em] text-white shadow-[0_16px_36px_rgba(51,65,85,0.24)] transition hover:-translate-y-0.5 hover:bg-slate-700 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                  onClick={() => {
                    if (isSettingsOpen) {
                      setIsSettingsOpen(false)
                      return
                    }

                    openSettingsDrawer()
                  }}
                >
                  <SettingsIcon />
                  Settings
                </button>
              </div>
            </header>

            <div
              ref={transcriptRef}
              className="min-h-0 overflow-y-auto rounded-[28px] border border-white/45 bg-white/48 px-4 py-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] backdrop-blur-xl [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden dark:border-white/10 dark:bg-slate-950/20 sm:px-6 sm:py-6"
            >
              {messages.length === 0 ? (
                <EmptyCanvas onQuickPrompt={setDraft} />
              ) : (
                <div className="grid gap-6">
                  {messages.map((message) => (
                    <article
                    key={message.id}
                    className={`max-w-[min(44rem,96%)] rounded-[28px] px-5 py-4 shadow-[0_22px_50px_rgba(167,186,228,0.16)] transition-transform duration-300 hover:-translate-y-0.5 ${
                      message.role === 'user'
                        ? 'ml-auto border border-slate-800/10 bg-slate-800 text-white dark:border-white/10 dark:bg-slate-100 dark:text-slate-950'
                        : 'border border-white/70 bg-white/86 text-slate-900 dark:border-white/10 dark:bg-white/8 dark:text-white'
                    }`}
                  >
                      <div className="mb-3 flex flex-wrap items-center gap-3 text-[0.7rem] uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                        <span className={message.role === 'user' ? 'text-white/72 dark:text-slate-500' : ''}>
                          {message.role === 'user' ? 'Operator' : 'Assistant'}
                        </span>
                        <span className={message.role === 'user' ? 'text-white/60 dark:text-slate-500' : ''}>
                          {formatTime(message.createdAt)}
                        </span>
                        <span
                          className={`rounded-full px-2 py-1 text-[0.62rem] ${
                            message.role === 'user'
                              ? 'bg-white/12 text-white/75 dark:bg-slate-900/10 dark:text-slate-500'
                              : statusPillClass(message.status)
                          }`}
                        >
                          {message.status}
                        </span>
                      </div>
                      {message.attachments && message.attachments.length > 0 ? (
                        <div className="mb-3 flex flex-wrap gap-2">
                          <MessageAttachmentBadge
                            attachments={message.attachments}
                            isUser={message.role === 'user'}
                          />
                        </div>
                      ) : null}
                      <MessageText
                        text={message.text || (message.status === 'streaming' ? '…' : ' ')}
                      />
                    </article>
                  ))}
                </div>
              )}
            </div>

            <form
              className="shrink-0 rounded-[28px] border border-white/55 bg-white/68 p-2.5 shadow-[0_26px_65px_rgba(110,129,187,0.16)] backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/22 sm:p-3"
              onSubmit={handleSubmit}
            >
              <input
                ref={attachmentInputRef}
                multiple
                className="hidden"
                type="file"
                onChange={(event) => {
                  void handleAttachmentInput(event)
                }}
              />

              {attachments.length > 0 ? (
                <div className="mb-3 flex flex-wrap gap-2">
                  {attachments.map((attachment) => {
                    const isRemoving = removingAttachmentIds.includes(attachment.id)

                    return (
                      <AttachmentChip
                        key={attachment.id}
                        attachment={attachment}
                        disabled={isRemoving}
                        onRemove={() => {
                          void handleRemoveAttachment(attachment.id)
                        }}
                      />
                    )
                  })}
                </div>
              ) : null}

              <div className="flex flex-col gap-2.5 xl:flex-row xl:items-end">
                <button
                  type="button"
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full border border-slate-900/10 bg-white/85 px-4 text-sm font-medium text-slate-700 transition hover:-translate-y-0.5 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  disabled={
                    isUploadingAttachments ||
                    attachments.length >= MAX_SESSION_ATTACHMENTS
                  }
                  onClick={() => attachmentInputRef.current?.click()}
                >
                  <PaperclipIcon />
                  {isUploadingAttachments
                    ? 'Uploading…'
                    : attachments.length >= MAX_SESSION_ATTACHMENTS
                      ? '5 files added'
                      : 'Add files'}
                </button>

                <label className="sr-only" htmlFor="message-draft">
                  Prompt
                </label>
                <div className="relative flex-1 rounded-[24px] border border-slate-900/10 bg-white/82 px-4 py-2 dark:border-white/10 dark:bg-white/5">
                  <textarea
                    ref={composerRef}
                    id="message-draft"
                    name="message-draft"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Ask OpenClaw to inspect the repo, explain the last run, or draft the next step."
                    rows={3}
                    className="w-full resize-none bg-transparent text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 dark:text-white dark:placeholder:text-slate-500"
                  />
                </div>

                <button
                  type={hasActiveRun ? 'button' : 'submit'}
                  disabled={
                    hasActiveRun
                      ? isAborting
                      : isSending || isAborting || !draft.trim()
                  }
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-slate-800 px-5 text-sm font-medium text-white shadow-[0_24px_60px_rgba(51,65,85,0.28)] transition hover:-translate-y-0.5 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                  onClick={hasActiveRun ? handleAbort : undefined}
                >
                  {hasActiveRun ? (isAborting ? 'Stopping…' : 'Stop') : 'Send'}
                  {hasActiveRun ? <StopIcon /> : <SendIcon />}
                </button>
              </div>

              {attachmentError || errorMessage ? (
                <div className="mt-2 space-y-1">
                  {attachmentError ? (
                    <p className="text-sm text-rose-600 dark:text-rose-300">
                      {attachmentError}
                    </p>
                  ) : null}
                  {errorMessage ? (
                    <p className="text-sm text-rose-600 dark:text-rose-300">
                      {errorMessage}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </form>
          </div>
      </section>

      <div
        className={`fixed inset-0 z-40 bg-slate-950/30 backdrop-blur-sm transition ${
          isSettingsOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={() => setIsSettingsOpen(false)}
      />

      <aside
        className={`fixed inset-y-2 left-2 z-50 w-[min(calc(100vw-1rem),410px)] overflow-x-hidden overflow-y-auto rounded-[32px] border border-white/50 bg-white/82 p-4 shadow-[0_35px_80px_rgba(20,28,58,0.22)] backdrop-blur-2xl transition-[transform,opacity] duration-300 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden dark:border-white/10 dark:bg-slate-950/82 dark:shadow-[0_35px_80px_rgba(2,8,18,0.62)] sm:inset-y-3 sm:left-3 sm:w-[min(calc(100vw-1.5rem),420px)] sm:p-5 ${
          isSettingsOpen
            ? 'translate-x-0 opacity-100'
            : 'pointer-events-none -translate-x-[calc(100%+1rem)] opacity-0 sm:-translate-x-[calc(100%+1.5rem)]'
        }`}
      >
        <div className="pointer-events-none absolute inset-x-10 top-0 h-36 rounded-full bg-[radial-gradient(circle,_rgba(255,255,255,0.8)_0%,rgba(255,255,255,0)_68%)] blur-2xl dark:bg-[radial-gradient(circle,_rgba(110,122,191,0.24)_0%,rgba(110,122,191,0)_70%)]" />

        <div className="relative z-10 grid min-w-0 gap-4 pr-2 sm:pr-3">
          <div className="flex min-w-0 items-center justify-between gap-4 overflow-hidden rounded-[26px] border border-white/50 bg-white/76 p-4 shadow-[0_18px_40px_rgba(173,187,221,0.22)] dark:border-white/10 dark:bg-white/6">
            <div className="flex items-center gap-3">
              <div className="flex size-12 items-center justify-center overflow-hidden rounded-[18px] border border-slate-900/10 bg-white shadow-[0_16px_35px_rgba(148,165,216,0.18)] dark:border-white/10 dark:bg-slate-950/50">
                <img
                  alt="ClawChat logo"
                  className="size-9 rounded-[14px] object-cover"
                  src="/clawchat.png"
                />
              </div>
              <div>
                <p className="text-[0.68rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                  Settings
                </p>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Theme, runtime, and config.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close settings drawer"
              className="inline-flex size-11 items-center justify-center rounded-full border border-slate-900/10 bg-white/85 text-slate-600 transition hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
              onClick={() => setIsSettingsOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>

          <section className="min-w-0 overflow-hidden rounded-[26px] border border-white/50 bg-white/76 p-4 shadow-[0_18px_40px_rgba(173,187,221,0.22)] dark:border-white/10 dark:bg-white/6">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[0.68rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                    Theme
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Light, dark, or follow the system.
                  </p>
                </div>
                <span className="rounded-full border border-slate-900/10 bg-slate-950/5 px-2.5 py-1 text-[0.65rem] uppercase tracking-[0.24em] text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
                  {resolvedTheme}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {([
                  ['light', 'Light', <SunIcon key="light" />],
                  ['dark', 'Dark', <MoonIcon key="dark" />],
                  ['system', 'System', <MonitorIcon key="system" />],
                ] as const).map(([value, label, icon]) => {
                  const isActive = preference === value

                  return (
                    <button
                      key={value}
                      type="button"
                      className={`inline-flex items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium transition ${
                        isActive
                          ? 'bg-slate-800 text-white shadow-[0_16px_36px_rgba(51,65,85,0.24)] dark:bg-white dark:text-slate-950'
                          : 'border border-slate-900/10 bg-white/75 text-slate-600 hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                      onClick={() => setPreference(value)}
                    >
                      {icon}
                      {label}
                    </button>
                  )
                })}
              </div>
          </section>

          <section className="min-w-0 overflow-hidden rounded-[26px] border border-white/50 bg-slate-900 p-4 text-white shadow-[0_22px_48px_rgba(51,65,85,0.28)] dark:border-white/10 dark:bg-slate-950">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[0.68rem] uppercase tracking-[0.3em] text-white/60">
                    Runtime
                  </p>
                  <h2 className="mt-2 text-lg font-medium">Gateway status</h2>
                </div>
                <StatusDot state={connectionState} />
              </div>

              <dl className="mt-5 grid gap-3 text-sm">
                <InfoRow label="Connection" value={connectionLabel(connectionState)} />
                <InfoRow
                  label="Session"
                  value={SESSION_KEY}
                />
                <InfoRow
                  label="Active runs"
                  value={hasActiveRun ? String(activeRunIds.length) : '0'}
                />
              </dl>
          </section>

          <section className="min-w-0 overflow-hidden rounded-[28px] border border-white/50 bg-white/78 p-4 shadow-[0_24px_60px_rgba(160,176,216,0.16)] dark:border-white/10 dark:bg-white/7">
              <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[0.68rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                    Config editor
                  </p>
                  <h2 className="mt-2 text-lg font-medium text-slate-950 dark:text-white">
                    OpenClaw configuration
                  </h2>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                    Save form values directly into the mounted
                    {' '}
                    <code className="break-all rounded bg-slate-950/5 px-1.5 py-0.5 text-[0.78em] dark:bg-white/10">
                      openclaw/config/openclaw.json
                    </code>
                    {' '}
                    file.
                  </p>
                </div>
                <button
                  type="button"
                  aria-busy={isConfigLoading}
                  className="inline-flex h-11 min-w-[8.5rem] shrink-0 items-center justify-center gap-2 rounded-full border border-slate-900/10 bg-white/85 px-4 text-sm font-medium text-slate-600 transition hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  disabled={isConfigLoading}
                  onClick={async () => {
                    configLoadPromiseRef.current = null
                    setConfigNotice(null)
                    await loadConfig({ announce: true })
                  }}
                >
                  <ReloadIcon spinning={isConfigLoading} />
                  {isConfigLoading ? 'Reloading…' : 'Reload'}
                </button>
              </div>

              <div className="mt-4 rounded-2xl border border-slate-900/8 bg-slate-950/[0.03] px-3 py-2 text-xs leading-6 text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
                <span>Source</span>
                <span className="mt-1 block break-all font-medium text-slate-700 dark:text-slate-200">
                  {configPath}
                </span>
              </div>

              <form className="mt-4 grid min-w-0 gap-4" onSubmit={handleSaveConfig}>
                <Field label="Workspace path" hint="Where OpenClaw stores workspace files.">
                  <input
                    type="text"
                    value={configForm.agentsWorkspace}
                    onChange={(event) =>
                      setConfigForm((current) => ({
                        ...current,
                        agentsWorkspace: event.target.value,
                      }))
                    }
                    className="min-w-0 w-full rounded-2xl border border-slate-900/10 bg-white/85 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-900/25 focus:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:border-white/25 dark:focus:bg-white/8"
                  />
                </Field>

                <Field label="Gateway mode" hint="Current default is local.">
                  <input
                    type="text"
                    value={configForm.gatewayMode}
                    onChange={(event) =>
                      setConfigForm((current) => ({
                        ...current,
                        gatewayMode: event.target.value,
                      }))
                    }
                    className="min-w-0 w-full rounded-2xl border border-slate-900/10 bg-white/85 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-900/25 focus:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:border-white/25 dark:focus:bg-white/8"
                  />
                </Field>

                <Field
                  label="Allowed origins"
                  hint="Use one origin per line. Blank input falls back to localhost defaults."
                >
                  <textarea
                    rows={4}
                    value={configForm.controlUiAllowedOrigins.join('\n')}
                    onChange={(event) =>
                      setConfigForm((current) => ({
                        ...current,
                        controlUiAllowedOrigins: parseOriginsInput(event.target.value),
                      }))
                    }
                    className="min-w-0 w-full resize-none rounded-2xl border border-slate-900/10 bg-white/85 px-4 py-3 text-sm leading-7 text-slate-900 outline-none transition focus:border-slate-900/25 focus:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:border-white/25 dark:focus:bg-white/8"
                  />
                </Field>

                <div className="min-w-0 rounded-[24px] border border-slate-900/10 bg-slate-950/[0.03] p-4 dark:border-white/10 dark:bg-slate-950/30">
                  <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-[0.68rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                        Generated preview
                      </p>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        The backend rewrites the config from these values.
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-slate-900/10 bg-white/80 px-2.5 py-1 text-[0.65rem] uppercase tracking-[0.24em] text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
                      {isConfigSaving ? 'Saving' : 'Ready'}
                    </span>
                  </div>

                  <pre className="mt-4 max-h-56 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-[22px] bg-slate-900 px-4 py-4 text-xs leading-6 text-cyan-100 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden dark:bg-slate-950">
                    {configRaw || renderConfigPreview(configForm)}
                  </pre>
                </div>

                <div className="flex min-w-0 flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <p className="max-w-full break-words text-xs leading-6 text-slate-500 dark:text-slate-400">
                    Save writes the file only. Restart the OpenClaw gateway after
                    changing config values.
                  </p>
                  <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    <button
                      type="button"
                      className="rounded-full border border-slate-900/10 bg-white/80 px-4 py-2 text-sm font-medium text-slate-600 transition hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                      onClick={() => {
                        setConfigForm(DEFAULT_CONFIG_VALUES)
                        setConfigRaw(renderConfigPreview(DEFAULT_CONFIG_VALUES))
                        setConfigNotice(null)
                        setConfigError(null)
                      }}
                    >
                      Reset form
                    </button>
                    <button
                      type="submit"
                      disabled={isConfigSaving}
                      className="rounded-full bg-slate-800 px-5 py-2 text-sm font-medium text-white shadow-[0_18px_40px_rgba(51,65,85,0.25)] transition hover:-translate-y-0.5 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-55 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                    >
                      {isConfigSaving ? 'Saving…' : 'Save config'}
                    </button>
                  </div>
                </div>
              </form>

              <div className="mt-3 min-h-6">
                {configError ? (
                  <p className="text-sm text-rose-600 dark:text-rose-300">
                    {configError}
                  </p>
                ) : configNotice ? (
                  <p className="text-sm text-emerald-600 dark:text-emerald-300">
                    {configNotice}
                  </p>
                ) : null}
              </div>
          </section>
        </div>
        </aside>
    </section>
  )
}

function EmptyCanvas({
  onQuickPrompt,
}: {
  onQuickPrompt: (prompt: string) => void
}) {
  return (
    <div className="flex min-h-full flex-col justify-between gap-8">
      <div className="flex justify-between gap-4">
        <div className="max-w-sm">
          <p className="text-[0.68rem] font-medium uppercase tracking-[0.34em] text-slate-500 dark:text-slate-400">
            Visual workspace
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.05em] text-slate-950 dark:text-white">
            A lighter frame for gateway-driven chat.
          </h2>
          <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-300">
            Start with a repository question, a review task, or a config update.
            The transcript stays in the middle while settings slide out from the
            drawer only when you need them.
          </p>
        </div>
        <div className="hidden rounded-full border border-white/60 bg-white/70 px-4 py-2 text-xs font-medium uppercase tracking-[0.26em] text-slate-500 shadow-[0_18px_35px_rgba(184,198,233,0.2)] backdrop-blur sm:inline-flex dark:border-white/10 dark:bg-white/6 dark:text-slate-300">
          Ready to stream
        </div>
      </div>

      <div className="relative mx-auto mt-2 h-[360px] w-full max-w-[760px]">
        <div className="absolute left-[8%] top-[10%] h-48 w-72 rotate-[-6deg] rounded-[30px] border border-white/60 bg-[linear-gradient(135deg,rgba(100,208,255,0.85),rgba(147,197,253,0.58),rgba(255,255,255,0.32))] p-5 shadow-[0_30px_70px_rgba(121,150,219,0.26)] dark:border-white/10 dark:bg-[linear-gradient(135deg,rgba(34,197,94,0.15),rgba(59,130,246,0.14),rgba(255,255,255,0.04))]">
          <p className="text-sm font-medium text-slate-900 dark:text-cyan-50">
            Configuration panel
          </p>
          <p className="mt-3 max-w-[13rem] text-sm leading-7 text-slate-700 dark:text-slate-300">
            Generate the OpenClaw config file from UI fields and save it without
            dropping into manual JSON edits.
          </p>
        </div>
        <div className="absolute right-[12%] top-[2%] flex h-52 w-80 rotate-[8deg] items-center justify-center rounded-[32px] border border-white/60 bg-[linear-gradient(180deg,rgba(255,255,255,0.86),rgba(229,235,255,0.72))] shadow-[0_30px_70px_rgba(140,152,214,0.28)] dark:border-white/10 dark:bg-[linear-gradient(180deg,rgba(15,23,42,0.82),rgba(30,41,59,0.62))]">
          <img
            alt="ClawChat logo"
            className="size-40 rounded-[32px] object-cover shadow-[0_20px_55px_rgba(0,0,0,0.14)]"
            src="/clawchat.png"
          />
        </div>
        <div className="absolute bottom-[8%] left-[18%] max-w-[320px] rounded-[28px] border border-white/70 bg-white/90 px-6 py-5 shadow-[0_28px_70px_rgba(153,170,224,0.28)] dark:border-white/10 dark:bg-white/10">
          <p className="text-[0.68rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
            Try one
          </p>
          <div className="mt-4 grid gap-2">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="rounded-[18px] border border-slate-900/10 bg-slate-950/5 px-4 py-3 text-left text-sm text-slate-700 transition hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                onClick={() => onQuickPrompt(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
        <SparkIcon />
        Your first prompt will create the assistant stream placeholder
        automatically.
      </div>
    </div>
  )
}

function Field({
  children,
  hint,
  label,
}: {
  children: ReactNode
  hint: string
  label: string
}) {
  return (
    <label className="grid min-w-0 gap-2">
      <span className="text-[0.7rem] font-medium uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
        {label}
      </span>
      {children}
      <span className="max-w-full break-words text-xs leading-6 text-slate-500 dark:text-slate-400">
        {hint}
      </span>
    </label>
  )
}

function InfoPill({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-white/60 bg-white/76 px-3 py-1.5 text-[0.68rem] font-medium uppercase tracking-[0.26em] text-slate-500 shadow-[0_10px_30px_rgba(175,194,236,0.18)] dark:border-white/10 dark:bg-white/6 dark:text-slate-300">
      {label}
    </span>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 border-b border-white/10 pb-3 last:border-b-0 last:pb-0">
      <dt className="text-white/55">{label}</dt>
      <dd className="min-w-0 break-all text-right font-medium text-white">{value}</dd>
    </div>
  )
}

function AttachmentChip({
  attachment,
  disabled,
  onRemove,
}: {
  attachment: SessionAttachment
  disabled: boolean
  onRemove: () => void
}) {
  return (
    <div
      className="inline-flex max-w-full items-center gap-3 rounded-full border border-slate-900/10 bg-white/84 px-3 py-2 text-slate-700 shadow-[0_10px_26px_rgba(148,163,184,0.14)] dark:border-white/10 dark:bg-white/6 dark:text-slate-100"
      title={attachment.workspacePath}
    >
      <FileIcon />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{attachment.name}</p>
        <p className="text-[0.68rem] text-slate-500 dark:text-slate-400">
          {formatFileSize(attachment.sizeBytes)}
        </p>
      </div>
      <button
        type="button"
        aria-label={`Remove ${attachment.name}`}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-slate-900/10 bg-white/85 text-slate-500 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
        disabled={disabled}
        onClick={onRemove}
      >
        <ChipRemoveIcon />
      </button>
    </div>
  )
}

function MessageAttachmentBadge({
  attachments,
  isUser,
}: {
  attachments: SessionAttachment[]
  isUser: boolean
}) {
  const names = attachments.map((attachment) => attachment.name)
  const summary =
    attachments.length === 1
      ? names[0]
      : `${attachments.length} files: ${names.slice(0, 2).join(', ')}${
          attachments.length > 2 ? ', …' : ''
        }`

  return (
    <span
      className={`inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-[0.72rem] font-medium ${
        isUser
          ? 'bg-white/12 text-white/80 dark:bg-slate-900/10 dark:text-slate-500'
          : 'bg-slate-900/6 text-slate-600 dark:bg-white/10 dark:text-slate-300'
      }`}
      title={names.join(', ')}
    >
      <PaperclipIcon />
      <span className="truncate">{summary}</span>
    </span>
  )
}

function MessageText({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/)

  return (
    <div className="space-y-4 text-sm leading-7 sm:text-[15px]">
      {blocks.map((block, blockIndex) => {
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
      })}
    </div>
  )
}

function StatusDot({ state }: { state: ChatConnectionState }) {
  return (
    <span
      className={`inline-flex size-3 rounded-full ${
        state === 'live'
          ? 'bg-emerald-400'
          : state === 'connecting'
            ? 'bg-amber-300'
            : 'bg-rose-400'
      }`}
    />
  )
}

function connectionLabel(state: ChatConnectionState): string {
  if (state === 'live') {
    return 'Live'
  }

  if (state === 'connecting') {
    return 'Connecting'
  }

  return 'Offline'
}

function statusPillClass(status: ChatMessage['status']): string {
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

function formatTime(createdAt: string): string {
  return new Intl.DateTimeFormat([], {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(createdAt))
}

function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`
  }

  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

function renderInlineMarkdown(text: string): ReactNode[] {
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

function mergeMessages(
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

function parseEvent<T>(event: MessageEvent): T {
  return JSON.parse(event.data) as T
}

function parseOriginsInput(value: string): string[] {
  return value
    .split(/\n|,/)
    .map((origin) => origin.trim())
    .filter(Boolean)
}

function renderConfigPreview(values: OpenClawConfigValues): string {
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

function CloseIcon() {
  return (
    <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none">
      <path
        d="M7 7 17 17M17 7 7 17"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg aria-hidden="true" className="size-[1.1rem] shrink-0" viewBox="0 0 24 24" fill="none">
      <path
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.65"
      />
      <path
        d="M12 15.25a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.65"
      />
    </svg>
  )
}

function MonitorIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <rect x="3.5" y="4.5" width="17" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 19.5h8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
      <path d="M12 16.5v3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
    </svg>
  )
}

function MoonIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <path
        d="M18.5 13.8A7.3 7.3 0 0 1 10.2 5.5a7.75 7.75 0 1 0 8.3 8.3Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function PaperclipIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <path
        d="M8.5 12.5 15 6a3 3 0 1 1 4.24 4.24l-9.2 9.2a5 5 0 0 1-7.07-7.07l9.2-9.2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
    </svg>
  )
}

function FileIcon() {
  return (
    <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none">
      <path
        d="M8 3.75h5.5L19.25 9.5v10.75A1.5 1.5 0 0 1 17.75 21h-9.5a1.5 1.5 0 0 1-1.5-1.5v-14A1.75 1.75 0 0 1 8.5 3.75Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      <path
        d="M13.5 3.75V9.5h5.75"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function ChipRemoveIcon() {
  return (
    <svg aria-hidden="true" className="size-3.5" viewBox="0 0 24 24" fill="none">
      <path
        d="M8 8 16 16M16 8 8 16"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.6"
      />
    </svg>
  )
}

function ReloadIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`size-4 shrink-0 ${spinning ? 'animate-spin' : ''}`}
      viewBox="0 0 24 24"
      fill="none"
    >
      <path
        d="M20 6.5V11h-4.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.85"
      />
      <path
        d="M18.6 10.4A7.5 7.5 0 0 0 5.9 7.8"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.85"
      />
      <path
        d="M4 17.5V13h4.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.85"
      />
      <path
        d="M5.4 13.6A7.5 7.5 0 0 0 18.1 16.2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.85"
      />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <path
        d="m20 4-8.6 16-2.1-6.6L3 11.2 20 4Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      <path d="M9.3 13.3 20 4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
    </svg>
  )
}

function SparkIcon() {
  return (
    <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none">
      <path
        d="m12 3 1.7 4.8L18.5 9l-4 2.9L15.7 17 12 14.2 8.3 17l1.2-5.1L5.5 9l4.8-1.2L12 3Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <rect x="7" y="7" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function SunIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M12 3v2.5M12 18.5V21M21 12h-2.5M5.5 12H3M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8M18.4 18.4l-1.8-1.8M7.4 7.4 5.6 5.6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}
