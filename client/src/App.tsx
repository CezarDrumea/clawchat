import { useThemePreference } from './app/use-theme-preference.ts'
import { ChatWorkbench } from './features/chat/chat-workbench.tsx'

function App() {
  const { preference, resolvedTheme, setPreference } = useThemePreference()

  return (
    <main className="min-h-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,_rgba(136,134,255,0.24),_transparent_30%),radial-gradient(circle_at_top_right,_rgba(255,206,120,0.20),_transparent_24%),linear-gradient(180deg,_#eef2ff_0%,_#e8ecff_35%,_#dfe6ff_100%)] text-slate-900 transition-colors duration-300 dark:bg-[radial-gradient(circle_at_top_left,_rgba(70,78,160,0.30),_transparent_26%),radial-gradient(circle_at_top_right,_rgba(117,84,181,0.20),_transparent_22%),linear-gradient(180deg,_#090b16_0%,_#0e1221_45%,_#131a29_100%)] dark:text-white">
      <div className="pointer-events-none fixed inset-0 bg-[linear-gradient(90deg,rgba(255,255,255,0.12)_0,rgba(255,255,255,0)_18%,rgba(255,255,255,0)_82%,rgba(255,255,255,0.12)_100%)] opacity-50 dark:opacity-20" />
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_20%_10%,rgba(255,255,255,0.85),transparent_24%),radial-gradient(circle_at_82%_18%,rgba(255,233,189,0.55),transparent_18%),radial-gradient(circle_at_70%_100%,rgba(132,169,255,0.18),transparent_22%)] mix-blend-screen dark:mix-blend-normal dark:opacity-40" />
      <ChatWorkbench
        preference={preference}
        resolvedTheme={resolvedTheme}
        setPreference={setPreference}
      />
    </main>
  )
}

export default App
