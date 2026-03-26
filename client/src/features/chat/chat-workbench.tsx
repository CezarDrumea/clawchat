import {
  startTransition,
  useEffect,
  useEffectEvent,
  useDeferredValue,
  useRef,
  useState,
} from 'react'

import {
  abortChatSession,
  sendChatMessage,
} from '../../lib/api/chat.ts'
import type {
  AssistantAbortedEvent,
  AssistantDeltaEvent,
  AssistantErrorEvent,
  AssistantFinalEvent,
  AssistantStartedEvent,
  ChatConnectionState,
  ChatMessage,
  ChatSnapshot,
} from './types.ts'

const SESSION_KEY = 'main'
const STARTER_PROMPTS = [
  'Summarize the current repo architecture in plain English.',
  'List the next implementation risks before Day 4.',
  'Write a crisp test plan for the gateway handshake and chat loop.',
]

export function ChatWorkbench() {
  const [connectionState, setConnectionState] =
    useState<ChatConnectionState>('connecting')
  const [activeRunIds, setActiveRunIds] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isAborting, setIsAborting] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const deferredMessages = useDeferredValue(messages)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const hasActiveRun = activeRunIds.length > 0

  const applySnapshot = useEffectEvent((snapshot: ChatSnapshot) => {
    startTransition(() => {
      setActiveRunIds(snapshot.activeRunIds)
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
    const stream = new EventSource(
      `/api/chat/stream?sessionKey=${encodeURIComponent(SESSION_KEY)}`,
    )

    const listeners = [
      ['snapshot', (event: MessageEvent) => applySnapshot(parseEvent<ChatSnapshot>(event))],
      [
        'assistant.started',
        (event: MessageEvent) =>
          applyStarted(parseEvent<AssistantStartedEvent>(event)),
      ],
      [
        'assistant.delta',
        (event: MessageEvent) => applyDelta(parseEvent<AssistantDeltaEvent>(event)),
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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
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
      setErrorMessage(
        error instanceof Error ? error.message : 'Abort failed',
      )
    } finally {
      setIsAborting(false)
    }
  }

  return (
    <section className="chat-layout">
      <header className="chat-header">
        <div>
          <p className="eyebrow">OpenClaw operator link</p>
          <h1>ClawChat</h1>
        </div>
        <div className="status-cluster">
          <StatusBadge state={connectionState} />
          <p className="session-tag">session {SESSION_KEY}</p>
        </div>
      </header>

      <section className="chat-notes">
        <p>
          Messages go through your backend over HTTP and SSE; the browser never
          touches Gateway auth directly.
        </p>
        <div className="prompt-row">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              className="prompt-chip"
              type="button"
              onClick={() => setDraft(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      </section>

      <section className="transcript-frame">
        <div className="transcript" ref={transcriptRef}>
          {messages.length === 0 ? (
            <EmptyState />
          ) : (
            messages.map((message) => (
              <article
                key={message.id}
                className={`message message-${message.role}`}
              >
                <div className="message-meta">
                  <span>{message.role === 'user' ? 'Operator' : 'Assistant'}</span>
                  <span>{formatTime(message.createdAt)}</span>
                  <span className={`message-state state-${message.status}`}>
                    {message.status}
                  </span>
                </div>
                <p className="message-text">
                  {message.text || (message.status === 'streaming' ? '…' : ' ')}
                </p>
              </article>
            ))
          )}
        </div>
      </section>

      <form className="composer" onSubmit={handleSubmit}>
        <label className="composer-label" htmlFor="message-draft">
          Prompt
        </label>
        <textarea
          id="message-draft"
          name="message-draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask OpenClaw to inspect the repo, explain the last commit, or plan the next slice."
          rows={4}
        />
        <div className="composer-footer">
          <p className="composer-hint">
            {hasActiveRun
              ? 'A run is active. Stop it before sending the next message.'
              : 'Streaming stays live while the run is active.'}
          </p>
          <div className="composer-actions">
            <button
              type="button"
              className="stop-button"
              disabled={!hasActiveRun || isAborting}
              onClick={handleAbort}
            >
              {isAborting ? 'Stopping…' : 'Stop run'}
            </button>
            <button
              type="submit"
              disabled={isSending || isAborting || hasActiveRun || !draft.trim()}
            >
              {isSending ? 'Dispatching…' : 'Send message'}
            </button>
          </div>
        </div>
        {errorMessage ? <p className="error-banner">{errorMessage}</p> : null}
      </form>
    </section>
  )
}

function StatusBadge({ state }: { state: ChatConnectionState }) {
  const label =
    state === 'live'
      ? 'gateway live'
      : state === 'connecting'
        ? 'connecting'
        : 'gateway offline'

  return <span className={`status-badge state-${state}`}>{label}</span>
}

function EmptyState() {
  return (
    <div className="empty-state">
      <p className="empty-state-title">No transcript yet.</p>
      <p>
        The first run should appear here as soon as `chat.send` acknowledges a
        run id and the assistant starts streaming `chat` events.
      </p>
    </div>
  )
}

function mergeMessages(
  currentMessages: ChatMessage[],
  nextMessages: ChatMessage[],
): ChatMessage[] {
  const merged = [...currentMessages]

  for (const nextMessage of nextMessages) {
    const existingIndex = merged.findIndex(
      (message) =>
        message.id === nextMessage.id ||
        (message.runId && nextMessage.runId && message.runId === nextMessage.runId),
    )

    if (existingIndex >= 0) {
      merged[existingIndex] = {
        ...merged[existingIndex],
        ...nextMessage,
      }
      continue
    }

    merged.push(nextMessage)
  }

  return merged
}

function parseEvent<T>(event: MessageEvent): T {
  return JSON.parse(event.data) as T
}

function formatTime(isoTimestamp: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(isoTimestamp))
}
