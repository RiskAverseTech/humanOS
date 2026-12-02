'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'

const PWA_LAST_LOCATION_KEY = 'humanos_pwa_last_location_v1'
const PWA_START_PATH = '/dashboard'
const RESUMABLE_PATHS = [
  /^\/dashboard$/,
  /^\/activity$/,
  /^\/search$/,
  /^\/notes(?:\/[^/]+)?$/,
  /^\/vault$/,
  /^\/todos$/,
  /^\/channels(?:\/[^/]+)?$/,
  /^\/chat(?:\/[^/]+)?$/,
  /^\/images$/,
  /^\/archives(?:\/[^/]+)?$/,
  /^\/settings$/,
]

type StandaloneNavigator = Navigator & {
  standalone?: boolean
}

function isStandaloneApp(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as StandaloneNavigator).standalone === true
}

function currentAppLocation(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`
}

function isResumableLocation(value: string): boolean {
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return false
    return RESUMABLE_PATHS.some((pattern) => pattern.test(url.pathname))
  } catch {
    return false
  }
}

function readLastLocation(): string | null {
  try {
    const value = window.localStorage.getItem(PWA_LAST_LOCATION_KEY)
    return value && isResumableLocation(value) ? value : null
  } catch {
    return null
  }
}

function rememberCurrentLocation(): void {
  const location = currentAppLocation()
  if (!isResumableLocation(location)) return
  try {
    window.localStorage.setItem(PWA_LAST_LOCATION_KEY, location)
  } catch {
    // Resume history is optional when local storage is unavailable.
  }
}

export function PwaRegister() {
  const pathname = usePathname()
  const router = useRouter()
  const launchHandledRef = useRef(false)

  useEffect(() => {
    if (!isStandaloneApp()) return
    if (!isResumableLocation(currentAppLocation())) return

    if (!launchHandledRef.current) {
      launchHandledRef.current = true
      const lastLocation = readLastLocation()
      if (pathname === PWA_START_PATH && lastLocation && lastLocation !== currentAppLocation()) {
        router.replace(lastLocation)
        return
      }
    }

    rememberCurrentLocation()
  }, [pathname, router])

  useEffect(() => {
    if (!isStandaloneApp()) return

    const rememberWhenHidden = () => {
      if (document.visibilityState === 'hidden') rememberCurrentLocation()
    }
    window.addEventListener('pagehide', rememberCurrentLocation)
    document.addEventListener('visibilitychange', rememberWhenHidden)
    return () => {
      window.removeEventListener('pagehide', rememberCurrentLocation)
      document.removeEventListener('visibilitychange', rememberWhenHidden)
    }
  }, [])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    if (process.env.NODE_ENV !== 'production') return

    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch((error) => {
        console.warn('Service worker registration failed:', error)
      })
    }

    if (document.readyState === 'complete') {
      register()
      return
    }

    window.addEventListener('load', register)
    return () => window.removeEventListener('load', register)
  }, [])

  return null
}
