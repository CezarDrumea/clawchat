import type { FormEvent, ReactNode } from 'react'

import type {
  ChatConnectionState,
  OpenClawConfigValues,
  ResolvedTheme,
  ThemePreference,
} from '../../types/index.ts'
import {
  connectionLabel,
  parseOriginsInput,
  renderConfigPreview,
} from '../../features/chat/utils.tsx'
import { CloseIcon, MonitorIcon, MoonIcon, ReloadIcon, SunIcon } from '../ui/icons.tsx'
import { StatusDot } from './status-dot.tsx'

interface SettingsDrawerProps {
  activeRunCount: number
  configError: string | null
  configForm: OpenClawConfigValues
  configNotice: string | null
  configPath: string
  configRaw: string
  connectionState: ChatConnectionState
  isConfigLoading: boolean
  isConfigSaving: boolean
  isOpen: boolean
  onBackdropClick: () => void
  onClose: () => void
  onConfigFormChange: (nextValues: OpenClawConfigValues) => void
  onReloadConfig: () => Promise<void>
  onResetConfig: () => void
  onSaveConfig: (event: FormEvent<HTMLFormElement>) => void
  preference: ThemePreference
  resolvedTheme: ResolvedTheme
  sessionKey: string
  setPreference: (nextPreference: ThemePreference) => void
}

export function SettingsDrawer({
  activeRunCount,
  configError,
  configForm,
  configNotice,
  configPath,
  configRaw,
  connectionState,
  isConfigLoading,
  isConfigSaving,
  isOpen,
  onBackdropClick,
  onClose,
  onConfigFormChange,
  onReloadConfig,
  onResetConfig,
  onSaveConfig,
  preference,
  resolvedTheme,
  sessionKey,
  setPreference,
}: SettingsDrawerProps) {
  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-slate-950/30 backdrop-blur-sm transition ${
          isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={onBackdropClick}
      />

      <aside
        className={`fixed inset-y-2 left-2 z-50 w-[min(calc(100vw-1rem),410px)] overflow-x-hidden overflow-y-auto rounded-[32px] border border-white/50 bg-white/82 p-4 shadow-[0_35px_80px_rgba(20,28,58,0.22)] backdrop-blur-2xl transition-[transform,opacity] duration-300 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden dark:border-white/10 dark:bg-slate-950/82 dark:shadow-[0_35px_80px_rgba(2,8,18,0.62)] sm:inset-y-3 sm:left-3 sm:w-[min(calc(100vw-1.5rem),420px)] sm:p-5 ${
          isOpen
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
              onClick={onClose}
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
              <InfoRow label="Session" value={sessionKey} />
              <InfoRow
                label="Active runs"
                value={activeRunCount > 0 ? String(activeRunCount) : '0'}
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
                  Save form values directly into the mounted{' '}
                  <code className="break-all rounded bg-slate-950/5 px-1.5 py-0.5 text-[0.78em] dark:bg-white/10">
                    openclaw/config/openclaw.json
                  </code>{' '}
                  file.
                </p>
              </div>
              <button
                type="button"
                aria-busy={isConfigLoading}
                className="inline-flex h-11 min-w-[8.5rem] shrink-0 items-center justify-center gap-2 rounded-full border border-slate-900/10 bg-white/85 px-4 text-sm font-medium text-slate-600 transition hover:-translate-y-0.5 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                disabled={isConfigLoading}
                onClick={() => void onReloadConfig()}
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

            <form className="mt-4 grid min-w-0 gap-4" onSubmit={onSaveConfig}>
              <Field label="Workspace path" hint="Where OpenClaw stores workspace files.">
                <input
                  type="text"
                  value={configForm.agentsWorkspace}
                  onChange={(event) =>
                    onConfigFormChange({
                      ...configForm,
                      agentsWorkspace: event.target.value,
                    })
                  }
                  className="min-w-0 w-full rounded-2xl border border-slate-900/10 bg-white/85 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-900/25 focus:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:border-white/25 dark:focus:bg-white/8"
                />
              </Field>

              <Field label="Gateway mode" hint="Current default is local.">
                <input
                  type="text"
                  value={configForm.gatewayMode}
                  onChange={(event) =>
                    onConfigFormChange({
                      ...configForm,
                      gatewayMode: event.target.value,
                    })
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
                    onConfigFormChange({
                      ...configForm,
                      controlUiAllowedOrigins: parseOriginsInput(event.target.value),
                    })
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
                    onClick={onResetConfig}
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
    </>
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

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 border-b border-white/10 pb-3 last:border-b-0 last:pb-0">
      <dt className="text-white/55">{label}</dt>
      <dd className="min-w-0 break-all text-right font-medium text-white">{value}</dd>
    </div>
  )
}
