// Sends an event to Google Analytics (the gtag snippet lives in public/index.html).
// Does nothing if the snippet is blocked, so the game never breaks because of tracking.
export function track(name: string, params?: Record<string, string | number | boolean>) {
  try {
    const gtag = (window as any).gtag
    if (typeof gtag === 'function') gtag('event', name, params)
  } catch (e) {
    // ignore
  }
}

// Buckets answer time so reports stay readable (avoids thousands of unique values).
export function timeBucket(ms: number): string {
  if (ms < 2000) return '<2s'
  if (ms < 4000) return '2-4s'
  if (ms < 8000) return '4-8s'
  return '8s+'
}
