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

// Buckets answer time to match scoring.ts's point knots, so reports line up with
// how many points an answer in that bucket was actually worth.
const TIME_BUCKET_EDGES = [100, 300, 500, 750, 1000, 1500, 2000, 2500, 3000]

export function timeBucket(ms: number): string {
  if (ms <= TIME_BUCKET_EDGES[0]) return `<=${TIME_BUCKET_EDGES[0]}ms`
  for (let i = 1; i < TIME_BUCKET_EDGES.length; i++) {
    if (ms <= TIME_BUCKET_EDGES[i]) return `${TIME_BUCKET_EDGES[i - 1]}-${TIME_BUCKET_EDGES[i]}ms`
  }
  return `${TIME_BUCKET_EDGES[TIME_BUCKET_EDGES.length - 1]}ms+`
}
