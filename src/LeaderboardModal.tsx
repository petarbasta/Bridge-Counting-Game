import React, { useEffect, useMemo, useState } from 'react'
import {
  Mode, MODES, ModeBoards, Period, PERIODS_HIGH_TO_LOW, ScoreEntry, TOP_N, MAX_NAME_LENGTH,
  loadBoards, rankOf, submitScore, getSavedName, saveName,
} from './leaderboard'
import { track } from './analytics'

export type GameResult = { mode: Mode, score: number }

type Props = {
  result: GameResult | null
  initialMode?: Mode
  onClose: () => void
  onPlayAgain: () => void
}

const MODE_LABEL: Record<Mode, string> = { endless: 'Endless', timed: 'Timed' }
const TAB_LABEL: Record<Period, string> = { daily: 'Daily', weekly: 'Weekly', alltime: 'All-time' }
const CHIP_LABEL: Record<Period, string> = { daily: 'today', weekly: 'this week', alltime: 'all-time' }
const TABS: Period[] = ['daily', 'weekly', 'alltime']
const CONFETTI_COLORS = ['#e5b53b', '#6d4fe0', '#3fb950', '#ed5f8f', '#4aa3ff']

const fmt = (n: number) => n.toLocaleString('en-US')

function Confetti() {
  const pieces = []
  for (let i = 0; i < 46; i++) {
    pieces.push(
      <i key={i} className={'confetti' + (i % 3 === 0 ? ' round' : '')} style={{
        left: ((i * 37) % 100) + '%',
        background: CONFETTI_COLORS[i % 5],
        animationDuration: (2.6 + (i % 5) * 0.6) + 's',
        animationDelay: -(i % 9) * 0.5 + 's',
      }} />
    )
  }
  return <div className="confetti-layer" aria-hidden="true">{pieces}</div>
}

export default function LeaderboardModal({ result, initialMode, onClose, onPlayAgain }: Props) {
  const [data, setData] = useState<ModeBoards | null>(null)
  const [local, setLocal] = useState(false)
  const [modeTab, setModeTab] = useState<Mode>(result ? result.mode : (initialMode || 'endless'))
  const [tab, setTab] = useState<Period>('daily')
  const [hadSavedName] = useState(() => !!getSavedName())
  const [name, setName] = useState(getSavedName() || 'Anonymous')
  const [savedId, setSavedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [celebrate, setCelebrate] = useState(false)
  const qualifies = !!result && result.score > 0

  // Load boards; with a result, open on the highest board the score makes.
  useEffect(() => {
    let cancelled = false
    const makesBoard = (b: ModeBoards, p: Period) => rankOf(b[result!.mode][p], result!.score) <= TOP_N
    ;(async () => {
      let loaded = await loadBoards()
      // The cache can be minutes old. Before celebrating a top-10 score, re-read the live boards
      // so we never tell someone they made it when someone else just pushed them out.
      if (result && qualifies && loaded.cached && PERIODS_HIGH_TO_LOW.some(p => makesBoard(loaded.boards, p))) {
        const fresh = await loadBoards({ force: true })
        if (!fresh.local) loaded = fresh // on a failed re-read, keep the cached boards
      }
      if (cancelled) return
      setData(loaded.boards)
      setLocal(loaded.local)
      if (result && qualifies) {
        const best = PERIODS_HIGH_TO_LOW.find(p => makesBoard(loaded.boards, p))
        if (best) { setTab(best); setCelebrate(true) }
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Rank per period for this game, computed without our own saved entry.
  const ranks = useMemo(() => {
    if (!result || !data) return null
    const r = {} as Record<Period, number>
    for (const p of TABS) r[p] = rankOf(data[result.mode][p].filter(e => e.id !== savedId), result.score)
    return r
  }, [result, data, savedId])

  const madePeriods = ranks && qualifies ? PERIODS_HIGH_TO_LOW.filter(p => ranks[p] <= TOP_N) : []
  const made = madePeriods.length > 0
  const showName = !!result && made && savedId === null
  const viewingResultMode = !!result && modeTab === result.mode

  const doSubmit = async (finalName: string) => {
    const id = await submitScore(finalName, result!.mode, result!.score)
    const local = id.startsWith('local-')
    track(local ? 'score_submit_failed' : 'score_submitted', {
      mode: result!.mode,
      period: madePeriods[0],
      rank: ranks ? ranks[madePeriods[0]] : 0,
      name_reused: hadSavedName,
    })
    return id
  }

  const save = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!result || !showName || saving) return
    const finalName = name.trim() || 'Anonymous'
    setSaving(true)
    saveName(finalName)
    const id = await doSubmit(finalName)
    const fresh = await loadBoards({ force: true })
    setData(fresh.boards)
    setLocal(fresh.local)
    setSavedId(id)
    setSaving(false)
  }

  // A score that makes a board is always saved, even if the card is closed without pressing Save.
  const leave = async (then: () => void) => {
    if (showName && !saving) {
      const finalName = name.trim() || 'Anonymous'
      saveName(finalName)
      await doSubmit(finalName)
    }
    then()
  }

  const rows = (() => {
    if (!data) return []
    const board = data[modeTab][tab].filter(e => e.id !== savedId)
    const saved = savedId ? data[modeTab][tab].find(e => e.id === savedId) : undefined
    const list: (ScoreEntry & { me?: boolean })[] = board.map(e => ({ ...e }))
    if (viewingResultMode && result && ranks && qualifies && ranks[tab] <= TOP_N) {
      const me = saved || { id: 'me', name: name.trim() || 'You', score: result.score }
      list.splice(ranks[tab] - 1, 0, { ...me, me: true })
    }
    return list.slice(0, TOP_N)
  })()
  const pinned = viewingResultMode && ranks && !(qualifies && ranks[tab] <= TOP_N) ? ranks[tab] : null

  const title = !result ? 'Leaderboard' : made ? 'You made the leaderboard!' : result.mode === 'timed' ? "Time's up" : 'Game over'

  return (
    <div className="overlay" onMouseDown={result ? undefined : onClose}>
      <form className="card" onMouseDown={e => e.stopPropagation()} onSubmit={save}>
        <button type="button" className="card-x" aria-label="Close" onClick={() => leave(onClose)}>×</button>
        {made && celebrate && <Confetti />}
        {(made || !result) && <div className="trophy-badge" aria-hidden="true">🏆</div>}
        <h2 className="card-title">{title}</h2>
        {result && <div className="final-score">{fmt(result.score)}</div>}
        {result && <p className="card-note">{MODE_LABEL[result.mode]}</p>}
        {result && made && ranks && (
          <div className="chips">
            {madePeriods.map((p, i) => (
              <span key={p} className={'chip' + (i === 0 ? ' chip-top' : '')}>#{ranks[p]} {CHIP_LABEL[p]}</span>
            ))}
          </div>
        )}
        {showName && (
          <div>
            <div className="name-label"><span>Name</span><span>{name.length}/{MAX_NAME_LENGTH}</span></div>
            <div className="name-row">
              <input className="text-input" maxLength={MAX_NAME_LENGTH} value={name} placeholder="Your name"
                onChange={e => setName(e.target.value)} />
              <button type="submit" className="btn-solid small" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        )}
        {!result && (
          <div className="seg seg-center">
            <div className="seg-thumb" style={{ transform: modeTab === 'timed' ? 'translateX(100%)' : 'translateX(0%)' }} />
            {MODES.map(m => (
              <button type="button" key={m} className={'seg-btn' + (m === modeTab ? ' seg-on' : '')} onClick={() => setModeTab(m)}>{MODE_LABEL[m]}</button>
            ))}
          </div>
        )}
        <div className="tabs">
          {TABS.map(t => (
            <button type="button" key={t} className={'tab' + (t === tab ? ' tab-on' : '')} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>
          ))}
        </div>
        <div className="lb-list">
          {rows.map((e, i) => (
            <div key={e.id} className={'lb-row' + (e.me ? ' lb-me' : '')}>
              <span className={'lb-rank' + (i < 3 ? ' gold' : '')}>{i + 1}</span>
              <span className="lb-name">{e.name}</span>
              <span className="lb-score">{fmt(e.score)}</span>
            </div>
          ))}
          {Array.from({ length: Math.max(0, TOP_N - rows.length) }, (_, j) => (
            <div key={'empty' + j} className="lb-row lb-empty">
              <span className="lb-rank">{rows.length + j + 1}</span>
              <span className="lb-name">&mdash;</span>
              <span className="lb-score">&mdash;</span>
            </div>
          ))}
          {pinned !== null && (
            <div className="lb-pinned">
              <div className="lb-row lb-me">
                <span className="lb-rank">{pinned}</span>
                <span className="lb-name">You</span>
                <span className="lb-score">{fmt(result!.score)}</span>
              </div>
            </div>
          )}
        </div>
        {local && <p className="card-note small">Online leaderboard unavailable. Scores are saved on this device.</p>}
        {result && (
          <div className="card-actions">
            <button type="button" className="btn-solid" onClick={() => leave(onPlayAgain)}>Play again</button>
          </div>
        )}
      </form>
    </div>
  )
}
