import type { ChatMessage, SessionAttachment } from '../../types/index.ts'
import {
  formatAttachmentSummary,
  formatTime,
  renderMessageBlocks,
  statusPillClass,
} from '../../features/chat/utils.tsx'
import { PaperclipIcon } from '../ui/icons.tsx'

export function ChatMessageCard({ message }: { message: ChatMessage }) {
  return (
    <article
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
      <div className="space-y-4 text-sm leading-7 sm:text-[15px]">
        {renderMessageBlocks(message.text || (message.status === 'streaming' ? '…' : ' '))}
      </div>
    </article>
  )
}

function MessageAttachmentBadge({
  attachments,
  isUser,
}: {
  attachments: SessionAttachment[]
  isUser: boolean
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-[0.72rem] font-medium ${
        isUser
          ? 'bg-white/12 text-white/80 dark:bg-slate-900/10 dark:text-slate-500'
          : 'bg-slate-900/6 text-slate-600 dark:bg-white/10 dark:text-slate-300'
      }`}
      title={attachments.map((attachment) => attachment.name).join(', ')}
    >
      <PaperclipIcon />
      <span className="truncate">{formatAttachmentSummary(attachments)}</span>
    </span>
  )
}
