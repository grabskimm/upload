import { useEffect } from 'react'

/** While files are being sent: keeps the screen on, and warns before the page is closed. */
export function useKeepOpen(active: boolean): void {
  useEffect(() => {
    if (!active) return

    let lock: WakeLockSentinel | undefined
    let ended = false
    const keepScreenOn = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (ended) await lock.release()
      } catch {
        // Phones refuse this in low-power mode. Sending still works.
      }
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()

    void keepScreenOn()
    // The browser drops the lock whenever the page is hidden.
    document.addEventListener('visibilitychange', keepScreenOn)
    window.addEventListener('beforeunload', warn)
    return () => {
      ended = true
      void lock?.release()
      document.removeEventListener('visibilitychange', keepScreenOn)
      window.removeEventListener('beforeunload', warn)
    }
  }, [active])
}
