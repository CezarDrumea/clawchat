import type { ChatConnectionState } from '../../types/index.ts'

export function StatusDot({ state }: { state: ChatConnectionState }) {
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
