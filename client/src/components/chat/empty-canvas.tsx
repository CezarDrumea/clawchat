import { STARTER_PROMPTS } from '../../features/chat/constants.ts'
import { SparkIcon } from '../ui/icons.tsx'

export function EmptyCanvas({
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
        <div className="absolute right-[12%] top-[2%] flex h-52 w-80 items-center justify-center rounded-[32px] border border-white/60 bg-[linear-gradient(180deg,rgba(255,255,255,0.86),rgba(229,235,255,0.72))] shadow-[0_30px_70px_rgba(140,152,214,0.28)] dark:border-white/10 dark:bg-[linear-gradient(180deg,rgba(15,23,42,0.82),rgba(30,41,59,0.62))]">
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
