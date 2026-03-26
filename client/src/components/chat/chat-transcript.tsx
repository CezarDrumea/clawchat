import type { RefObject } from 'react'

import type { ChatMessage } from '../../types/index.ts'
import { EmptyCanvas } from './empty-canvas.tsx'
import { ChatMessageCard } from './chat-message-card.tsx'

interface ChatTranscriptProps {
  messages: ChatMessage[]
  onQuickPrompt: (prompt: string) => void
  transcriptRef: RefObject<HTMLDivElement | null>
}

export function ChatTranscript({
  messages,
  onQuickPrompt,
  transcriptRef,
}: ChatTranscriptProps) {
  return (
    <div
      ref={transcriptRef}
      className="min-h-0 overflow-y-auto rounded-[28px] border border-white/45 bg-white/48 px-4 py-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] backdrop-blur-xl [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden dark:border-white/10 dark:bg-slate-950/20 sm:px-6 sm:py-6"
    >
      {messages.length === 0 ? (
        <EmptyCanvas onQuickPrompt={onQuickPrompt} />
      ) : (
        <div className="grid gap-6">
          {messages.map((message) => (
            <ChatMessageCard key={message.id} message={message} />
          ))}
        </div>
      )}
    </div>
  )
}
