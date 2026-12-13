// Points for a correct answer, by time taken (ms). Straight lines between these points,
// rounded to the nearest 100: 10,000 at 100 ms or faster, down to 100 at 3 s or slower.
const KNOTS: [number, number][] = [
  [100, 10000], [300, 8800], [500, 7500], [750, 6300], [1000, 5100],
  [1500, 3800], [2000, 2600], [2500, 1300], [3000, 100],
]

export function pointsFor(ms: number): number {
  if (ms <= KNOTS[0][0]) return KNOTS[0][1]
  const last = KNOTS[KNOTS.length - 1]
  if (ms >= last[0]) return last[1]
  for (let i = 1; i < KNOTS.length; i++) {
    const [t1, p1] = KNOTS[i]
    if (ms <= t1) {
      const [t0, p0] = KNOTS[i - 1]
      const value = p0 + (p1 - p0) * (ms - t0) / (t1 - t0)
      return Math.round(value / 100) * 100
    }
  }
  return last[1]
}
