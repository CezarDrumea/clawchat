import type { SessionAttachment } from '../../types/index.ts'
import { formatFileSize } from '../../features/chat/utils.tsx'
import { ChipRemoveIcon, FileIcon } from '../ui/icons.tsx'

interface AttachmentChipProps {
  attachment: SessionAttachment
  disabled: boolean
  onRemove: () => void
}

export function AttachmentChip({
  attachment,
  disabled,
  onRemove,
}: AttachmentChipProps) {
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
