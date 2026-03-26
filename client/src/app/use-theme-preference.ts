import { useEffect, useState } from 'react'

import type {
  ResolvedTheme,
  ThemePreference,
} from '../features/chat/types.ts'

const STORAGE_KEY = 'clawchat-theme-preference'

export function useThemePreference(): {
  preference: ThemePreference
  resolvedTheme: ResolvedTheme
  setPreference: (nextPreference: ThemePreference) => void
} {
  const [preference, setPreference] = useState<ThemePreference>(() => {
    if (typeof window === 'undefined') {
      return 'system'
    }

    const storedPreference = window.localStorage.getItem(STORAGE_KEY)

    return storedPreference === 'light' ||
      storedPreference === 'dark' ||
      storedPreference === 'system'
      ? storedPreference
      : 'system'
  })
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(preference),
  )

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')

    const applyTheme = () => {
      const nextTheme = resolveTheme(preference, mediaQuery.matches)
      setResolvedTheme(nextTheme)
      document.documentElement.classList.toggle('dark', nextTheme === 'dark')
      document.documentElement.style.colorScheme = nextTheme
    }

    applyTheme()
    mediaQuery.addEventListener('change', applyTheme)
    window.localStorage.setItem(STORAGE_KEY, preference)

    return () => {
      mediaQuery.removeEventListener('change', applyTheme)
    }
  }, [preference])

  return {
    preference,
    resolvedTheme,
    setPreference,
  }
}

function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark?: boolean,
): ResolvedTheme {
  const prefersDark =
    systemPrefersDark ??
    (typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false)

  if (preference === 'system') {
    return prefersDark ? 'dark' : 'light'
  }

  return preference
}
