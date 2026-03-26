import type {
  ChangeEvent,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
} from 'react'

import type { SessionAttachment } from '../../types/index.ts'
import { MAX_SESSION_ATTACHMENTS } from '../../features/chat/constants.ts'
import { AttachmentChip } from './attachment-chip.tsx'
import { PaperclipIcon, SendIcon, StopIcon } from '../ui/icons.tsx'

interface ChatComposerProps {
  attachmentError: string | null
  attachmentInputRef: RefObject<HTMLInputElement | null>
  attachments: SessionAttachment[]
  draft: string
  errorMessage: string | null
  hasActiveRun: boolean
  isAborting: boolean
  isSending: boolean
  isUploadingAttachments: boolean
  onAbort: () => void
  onAttachmentInput: (event: ChangeEvent<HTMLInputElement>) => void
  onDraftChange: (value: string) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void
  onRemoveAttachment: (attachmentId: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  removingAttachmentIds: string[]
}

export function ChatComposer({
  attachmentError,
  attachmentInputRef,
  attachments,
  draft,
  errorMessage,
  hasActiveRun,
  isAborting,
  isSending,
  isUploadingAttachments,
  onAbort,
  onAttachmentInput,
  onDraftChange,
  onKeyDown,
  onRemoveAttachment,
  onSubmit,
  removingAttachmentIds,
}: ChatComposerProps) {
  return (
    <form
      className="shrink-0 rounded-[28px] border border-white/55 bg-white/68 p-2.5 shadow-[0_26px_65px_rgba(110,129,187,0.16)] backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/22 sm:p-3"
      onSubmit={onSubmit}
    >
      <input
        ref={attachmentInputRef}
        multiple
        className="hidden"
        type="file"
        onChange={onAttachmentInput}
      />

      {attachments.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {attachments.map((attachment) => (
            <AttachmentChip
              key={attachment.id}
              attachment={attachment}
              disabled={removingAttachmentIds.includes(attachment.id)}
              onRemove={() => onRemoveAttachment(attachment.id)}
            />
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-end">
        <button
          type="button"
          className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full border border-slate-900/10 bg-white/85 px-4 text-sm font-medium text-slate-700 transition hover:-translate-y-0.5 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          disabled={isUploadingAttachments || attachments.length >= MAX_SESSION_ATTACHMENTS}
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
            id="message-draft"
            name="message-draft"
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={onKeyDown}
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
          onClick={hasActiveRun ? onAbort : undefined}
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
  )
}
