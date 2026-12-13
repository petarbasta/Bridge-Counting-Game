import { pointsFor } from './scoring'

test('fastest and slowest answers', () => {
  expect(pointsFor(0)).toBe(10000)
  expect(pointsFor(100)).toBe(10000)
  expect(pointsFor(3000)).toBe(100)
  expect(pointsFor(9000)).toBe(100)
})

test('known points on the curve', () => {
  expect(pointsFor(300)).toBe(8800)
  expect(pointsFor(1000)).toBe(5100)
  expect(pointsFor(2000)).toBe(2600)
})

test('always a multiple of 100 and never increases with time', () => {
  let previous = Infinity
  for (let ms = 0; ms <= 3500; ms += 7) {
    const p = pointsFor(ms)
    expect(p % 100).toBe(0)
    expect(p).toBeLessThanOrEqual(previous)
    previous = p
  }
})
