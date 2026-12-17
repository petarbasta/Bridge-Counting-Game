import firebaseConfig from './firebaseConfig.json'

export type Mode = 'endless' | 'timed'
export type Period = 'daily' | 'weekly' | 'alltime'
export type ScoreEntry = { id: string, name: string, score: number }
export type Boards = Record<Period, ScoreEntry[]>
export type ModeBoards = Record<Mode, Boards>

export const MODES: Mode[] = ['endless', 'timed']
const PERIODS: Period[] = ['daily', 'weekly', 'alltime']
// Highest level first
export const PERIODS_HIGH_TO_LOW: Period[] = ['alltime', 'weekly', 'daily']
export const TOP_N = 10
export const MAX_NAME_LENGTH = 20
const TIMEOUT_MS = 5000
const NAME_KEY = 'bridge_player_name'
const LOCAL_KEY = 'bridge_local_scores'
const CACHE_TTL_MS = 10 * 60 * 1000

type StoredScore = ScoreEntry & { mode: Mode, day: string, week: string }

// Days and weeks are UTC so every player shares the same boundaries. Weeks start on Monday.
function utcDay(d: Date = new Date()) {
  return d.toISOString().slice(0, 10)
}
function weekStart(d: Date = new Date()) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7))
  return x.toISOString().slice(0, 10)
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)
    p.then(v => { clearTimeout(t); resolve(v) }, e => { clearTimeout(t); reject(e) })
  })
}

// Talks to Firestore over its REST API, so no SDK is needed.
// `npm start` uses the local Firestore emulator (never production data); builds use the real database.
const EMULATOR_HOST = window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname
const PROJECT_ID = process.env.NODE_ENV === 'development' ? 'demo-bridge' : firebaseConfig.projectId
const BASE = process.env.NODE_ENV === 'development'
  ? `http://${EMULATOR_HOST}:8081/v1/projects/${PROJECT_ID}/databases/(default)/documents`
  : `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`
const DOC_ROOT = `projects/${PROJECT_ID}/databases/(default)/documents`
const KEY = `?key=${process.env.NODE_ENV === 'development' ? 'demo' : firebaseConfig.apiKey}`

// Filler shown when a board has few or no real scores yet, so it's never empty.
// Sorted into every board by score, so real scores push them down and eventually off the list.
const BOTS: ScoreEntry[] = [
  { id: 'bot-roger', name: 'Roger Bot', score: 100000 },
  { id: 'bot-mark', name: 'Mark Bot', score: 90000 },
  { id: 'bot-linda', name: 'Linda Bot', score: 80000 },
  { id: 'bot-steve', name: 'Steve Bot', score: 70000 },
  { id: 'bot-kevin', name: 'Kevin Bot', score: 60000 },
  { id: 'bot-nancy', name: 'Nancy Bot', score: 50000 },
  { id: 'bot-gary', name: 'Gary Bot', score: 40000 },
  { id: 'bot-diane', name: 'Diane Bot', score: 30000 },
  { id: 'bot-frank', name: 'Frank Bot', score: 20000 },
  { id: 'bot-patty', name: 'Patty Bot', score: 10000 },
]

const byScore = (a: ScoreEntry, b: ScoreEntry) => b.score - a.score

// Each board is its own small document (at most TOP_N real entries), named so that daily and
// weekly boards roll over automatically: a new day/week just means a doc that doesn't exist yet.
function boardId(mode: Mode, period: Period): string {
  if (period === 'alltime') return `alltime_${mode}`
  if (period === 'daily') return `daily_${mode}_${utcDay()}`
  return `weekly_${mode}_${weekStart()}`
}

type RawBoard = { entries: ScoreEntry[], exists: boolean, updateTime?: string }

async function getBoard(mode: Mode, period: Period): Promise<RawBoard> {
  const res = await fetch(`${BASE}/leaderboards/${boardId(mode, period)}${KEY}`)
  if (res.status === 404) return { entries: [], exists: false }
  if (!res.ok) throw new Error('board fetch failed: ' + res.status)
  const doc = await res.json()
  const values = doc.fields?.entries?.arrayValue?.values || []
  const entries: ScoreEntry[] = values.map((v: any) => ({
    id: String(v.mapValue.fields.id.stringValue),
    name: String(v.mapValue.fields.name.stringValue),
    score: Number(v.mapValue.fields.score.integerValue),
  }))
  return { entries, exists: true, updateTime: doc.updateTime }
}

function entriesValue(entries: ScoreEntry[]) {
  return { arrayValue: { values: entries.map(e => ({
    mapValue: { fields: {
      id: { stringValue: e.id },
      name: { stringValue: e.name },
      score: { integerValue: String(e.score) },
    } } })) } }
}

// Writes the whole board in one shot, guarded by a precondition so a concurrent writer can
// never be silently clobbered: Firestore rejects the write if the document changed since we
// read it (or already exists, for a brand-new board), and the caller retries from a fresh read.
async function commitBoard(mode: Mode, period: Period, entries: ScoreEntry[], precondition: { exists: false } | { updateTime: string }): Promise<boolean> {
  const name = `${DOC_ROOT}/leaderboards/${boardId(mode, period)}`
  const res = await fetch(`${BASE}:commit${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [{
      update: { name, fields: { entries: entriesValue(entries) } },
      currentDocument: precondition,
    }] }),
  })
  return res.ok
}

// Re-reads the real board immediately before writing (never trusts the display cache), and
// retries a few times if another submission races it for the same slot.
async function tryQualifyAndWrite(mode: Mode, period: Period, entry: ScoreEntry): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const board = await getBoard(mode, period)
    const last = board.entries[board.entries.length - 1]
    const qualifies = board.entries.length < TOP_N || entry.score > last.score
    if (!qualifies) return false
    const next = [...board.entries, entry].sort(byScore).slice(0, TOP_N)
    const ok = await commitBoard(mode, period, next, board.exists ? { updateTime: board.updateTime! } : { exists: false })
    if (ok) return true
  }
  return false
}

async function remoteBoards(): Promise<ModeBoards> {
  const pairs = MODES.flatMap(m => PERIODS.map(p => ({ m, p })))
  const boards = await Promise.all(pairs.map(({ m, p }) => getBoard(m, p)))
  const out = {} as ModeBoards
  pairs.forEach(({ m, p }, i) => {
    if (!out[m]) out[m] = {} as Boards
    out[m][p] = [...boards[i].entries, ...BOTS].sort(byScore)
  })
  return out
}

function strip(list: StoredScore[], mode: Mode): ScoreEntry[] {
  const real = list.filter(s => s.mode === mode).map(s => ({ id: s.id, name: s.name, score: s.score }))
  return [...real, ...BOTS].sort(byScore)
}

function group(daily: StoredScore[], weekly: StoredScore[], all: StoredScore[]): ModeBoards {
  const out = {} as ModeBoards
  for (const m of MODES) out[m] = { daily: strip(daily, m), weekly: strip(weekly, m), alltime: strip(all, m) }
  return out
}

// Fallback used when Firestore is unreachable or not set up: scores stay on this device.
function readLocal(): StoredScore[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]') } catch (e) { return [] }
}
function localBoards(): ModeBoards {
  const all = readLocal()
  const day = utcDay(), week = weekStart()
  return group(all.filter(s => s.day === day), all.filter(s => s.week === week), all)
}

// `cached` is true when the boards came from the in-memory cache rather than a fresh read.
export type BoardsResult = { boards: ModeBoards, local: boolean, cached?: boolean }

// Cached for CACHE_TTL_MS so replaying several games in a row doesn't re-fetch every board on
// every game-over; pass { force: true } to bypass it (after a write, or to double-check a
// score that looks like it makes a board). The cache is also dropped when the UTC day changes
// (a new day, and on Mondays a new week, starts with empty boards).
let cache: { result: BoardsResult, fetchedAt: number, day: string } | null = null

export async function loadBoards(opts: { force?: boolean } = {}): Promise<BoardsResult> {
  const day = utcDay()
  if (!opts.force && cache && cache.day === day && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return { ...cache.result, cached: true }
  }
  const result = await (async (): Promise<BoardsResult> => {
    try { return { boards: await withTimeout(remoteBoards()), local: false } }
    catch (e) { return { boards: localBoards(), local: true } }
  })()
  // A failed read falls back to this device's scores; don't let that replace a good cached copy.
  if (!result.local || !cache || cache.day !== day) cache = { result, fetchedAt: Date.now(), day }
  return result
}

export async function submitScore(name: string, mode: Mode, score: number): Promise<string> {
  const clean = name.trim().slice(0, MAX_NAME_LENGTH)
  const id = 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  const entry: ScoreEntry = { id, name: clean, score }
  try {
    await withTimeout(Promise.all(PERIODS.map(p => tryQualifyAndWrite(mode, p, entry))))
    return id
  } catch (e) {
    const all = readLocal()
    all.push({ id, name: clean, score, mode, day: utcDay(), week: weekStart() })
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(all)) } catch (err) { /* ignore */ }
    return id
  } finally {
    // The cached boards are now out of date (even a timed-out write may have landed), so the next
    // read must go to the server. Covers every route to the board: Save, closing the card, Play again.
    cache = null
  }
}

// Where a new score would land: ties go below existing entries.
export function rankOf(list: ScoreEntry[], score: number): number {
  return list.filter(e => e.score >= score).length + 1
}

export function getSavedName(): string {
  try { return localStorage.getItem(NAME_KEY) || '' } catch (e) { return '' }
}
export function saveName(name: string) {
  try { localStorage.setItem(NAME_KEY, name) } catch (e) { /* ignore */ }
}
