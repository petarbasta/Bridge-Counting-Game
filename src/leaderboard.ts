import firebaseConfig from './firebaseConfig.json'

export type Mode = 'endless' | 'timed'
export type Period = 'daily' | 'weekly' | 'alltime'
export type ScoreEntry = { id: string, name: string, score: number, solved: number }
export type Boards = Record<Period, ScoreEntry[]>
export type ModeBoards = Record<Mode, Boards>

export const MODES: Mode[] = ['endless', 'timed']
// Highest level first
export const PERIODS_HIGH_TO_LOW: Period[] = ['alltime', 'weekly', 'daily']
export const TOP_N = 10
export const MAX_NAME_LENGTH = 20
const FETCH_LIMIT = 500
const TIMEOUT_MS = 5000
const NAME_KEY = 'bridge_player_name'
const LOCAL_KEY = 'bridge_local_scores'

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
const BASE = process.env.NODE_ENV === 'development'
  ? `http://${EMULATOR_HOST}:8081/v1/projects/demo-bridge/databases/(default)/documents`
  : `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`
const KEY = `?key=${process.env.NODE_ENV === 'development' ? 'demo' : firebaseConfig.apiKey}`

// Filler shown when a board has few or no real scores yet, so it's never empty.
// Sorted into every board by score, so real scores push them down and eventually off the list.
const BOTS: ScoreEntry[] = [
  { id: 'bot-roger', name: 'Roger Bot', score: 100000, solved: 0 },
  { id: 'bot-mark', name: 'Mark Bot', score: 90000, solved: 0 },
  { id: 'bot-linda', name: 'Linda Bot', score: 80000, solved: 0 },
  { id: 'bot-steve', name: 'Steve Bot', score: 70000, solved: 0 },
  { id: 'bot-kevin', name: 'Kevin Bot', score: 60000, solved: 0 },
  { id: 'bot-nancy', name: 'Nancy Bot', score: 50000, solved: 0 },
  { id: 'bot-gary', name: 'Gary Bot', score: 40000, solved: 0 },
  { id: 'bot-diane', name: 'Diane Bot', score: 30000, solved: 0 },
  { id: 'bot-frank', name: 'Frank Bot', score: 20000, solved: 0 },
  { id: 'bot-patty', name: 'Patty Bot', score: 10000, solved: 0 },
]

const byScore = (a: ScoreEntry, b: ScoreEntry) => b.score - a.score

async function runQuery(structuredQuery: object): Promise<StoredScore[]> {
  const res = await fetch(`${BASE}:runQuery${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'scores' }], limit: FETCH_LIMIT, ...structuredQuery } }),
  })
  if (!res.ok) throw new Error('query failed: ' + res.status)
  const rows: any[] = await res.json()
  return rows.filter(r => r.document).map(r => {
    const f = r.document.fields
    return {
      id: String(r.document.name).split('/').pop() as string,
      name: String(f.name.stringValue),
      score: Number(f.score.integerValue),
      solved: Number(f.solved.integerValue),
      mode: f.mode.stringValue as Mode,
      day: String(f.day.stringValue),
      week: String(f.week.stringValue),
    }
  })
}

const equals = (field: string, value: string) => ({
  fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } },
})

// Daily and weekly use a single equality filter (no composite index); all-time needs the
// mode + score index in firestore.indexes.json.
async function remoteBoards(): Promise<ModeBoards> {
  const [daily, weekly, endless, timed] = await Promise.all([
    runQuery({ where: equals('day', utcDay()) }),
    runQuery({ where: equals('week', weekStart()) }),
    runQuery({ where: equals('mode', 'endless'), orderBy: [{ field: { fieldPath: 'score' }, direction: 'DESCENDING' }] }),
    runQuery({ where: equals('mode', 'timed'), orderBy: [{ field: { fieldPath: 'score' }, direction: 'DESCENDING' }] }),
  ])
  return group(daily, weekly, { endless, timed })
}

function strip(list: StoredScore[], mode: Mode): ScoreEntry[] {
  const real = list.filter(s => s.mode === mode).map(s => ({ id: s.id, name: s.name, score: s.score, solved: s.solved }))
  return [...real, ...BOTS].sort(byScore)
}

function group(daily: StoredScore[], weekly: StoredScore[], alltime: Record<Mode, StoredScore[]>): ModeBoards {
  const out = {} as ModeBoards
  for (const m of MODES) out[m] = { daily: strip(daily, m), weekly: strip(weekly, m), alltime: strip(alltime[m], m) }
  return out
}

// Fallback used when Firestore is unreachable or not set up: scores stay on this device.
function readLocal(): StoredScore[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]') } catch (e) { return [] }
}
function localBoards(): ModeBoards {
  const all = readLocal()
  const day = utcDay(), week = weekStart()
  return group(all.filter(s => s.day === day), all.filter(s => s.week === week), { endless: all, timed: all })
}

export type BoardsResult = { boards: ModeBoards, local: boolean }

export async function loadBoards(): Promise<BoardsResult> {
  try {
    return { boards: await withTimeout(remoteBoards()), local: false }
  } catch (e) {
    return { boards: localBoards(), local: true }
  }
}

export async function submitScore(name: string, mode: Mode, score: number, solved: number): Promise<string> {
  const clean = name.trim().slice(0, MAX_NAME_LENGTH)
  try {
    const res = await withTimeout(fetch(`${BASE}/scores${KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: {
        name: { stringValue: clean },
        score: { integerValue: String(score) },
        solved: { integerValue: String(solved) },
        mode: { stringValue: mode },
        day: { stringValue: utcDay() },
        week: { stringValue: weekStart() },
      } }),
    }))
    if (!res.ok) throw new Error('save failed: ' + res.status)
    const doc = await res.json()
    return String(doc.name).split('/').pop() as string
  } catch (e) {
    const id = 'local-' + Date.now()
    const all = readLocal()
    all.push({ id, name: clean, score, solved, mode, day: utcDay(), week: weekStart() })
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(all)) } catch (err) { /* ignore */ }
    return id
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
