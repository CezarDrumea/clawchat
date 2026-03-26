import type { ChatConnectionState } from '../../types/index.ts'
import { connectionLabel } from '../../features/chat/utils.tsx'
import { SettingsIcon } from '../ui/icons.tsx'
import { StatusDot } from './status-dot.tsx'

interface ChatHeaderProps {
  activeRunCount: number
  connectionState: ChatConnectionState
  isSettingsOpen: boolean
  onToggleSettings: () => void
  resolvedThemeLabel: string
  sessionKey: string
}

export function ChatHeader({
  activeRunCount,
  connectionState,
  isSettingsOpen,
  onToggleSettings,
  resolvedThemeLabel,
  sessionKey,
}: ChatHeaderProps) {
  return (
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
          {connectionState === 'live' ? 'Gateway live' : connectionLabel(connectionState)}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2.5">
        <InfoPill label={`Session ${sessionKey}`} />
        <InfoPill
          label={
            activeRunCount > 0
              ? `${activeRunCount} run${activeRunCount > 1 ? 's' : ''} active`
              : 'No active run'
          }
        />
        <InfoPill label={resolvedThemeLabel} />
        <button
          type="button"
          aria-expanded={isSettingsOpen}
          aria-label={isSettingsOpen ? 'Close settings drawer' : 'Open settings drawer'}
          className="inline-flex items-center gap-2 rounded-full bg-slate-800 px-4 py-1.5 text-[0.68rem] font-medium uppercase tracking-[0.26em] text-white shadow-[0_16px_36px_rgba(51,65,85,0.24)] transition hover:-translate-y-0.5 hover:bg-slate-700 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
          onClick={onToggleSettings}
        >
          <SettingsIcon />
          Settings
        </button>
      </div>
    </header>
  )
}

function InfoPill({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-white/60 bg-white/76 px-3 py-1.5 text-[0.68rem] font-medium uppercase tracking-[0.26em] text-slate-500 shadow-[0_10px_30px_rgba(175,194,236,0.18)] dark:border-white/10 dark:bg-white/6 dark:text-slate-300">
      {label}
    </span>
  )
}
