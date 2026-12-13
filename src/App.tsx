import React, { Component } from 'react';
import './App.css';
import { track, timeBucket } from './analytics'
import { pointsFor } from './scoring'
import { Mode } from './leaderboard'
import LeaderboardModal, { GameResult } from './LeaderboardModal'
import HowToPlay from './HowToPlay'

// Timed: a 30 s clock that runs only while answering; a wrong answer costs 3 s.
const TIMED_TOTAL_MS = 30000
const TIMED_PENALTY_MS = 3000
const TIMED_REVEAL_MS = 300
const TIMED_FEEDBACK_MS = 400
// Endless: 3 lives, 3 s per problem shrinking 4% per correct answer down to 0.5 s.
// The number reveal speeds up with it, from 300 ms to 80 ms per number.
const LIVES = 3
const ENDLESS_START_MS = 3000
const ENDLESS_FLOOR_MS = 500
const ENDLESS_DECAY = 0.96
const LIFE_LOST_PAUSE_MS = 1100

type Phase = 'idle' | 'reveal' | 'answering' | 'feedback'
type Outcome = 'neutral' | 'correct' | 'wrong'

type BridgeState = {
  mode: Mode
  running: boolean
  phase: Phase
  shown: (number | string | null)[]
  outcome: Outcome
  score: number
  lastPoints: number | null
  lives: number
  breakIndex: number
  attempts: number
  problemLimitMs: number
  limitMs: number
  remainingMs: number
  clockMs: number
  penaltyFlash: boolean
  shaking: boolean
  showLeaderboard: boolean
  showHelp: boolean
  result: GameResult | null
  correctAnswers: number
  incorrectAnswers: number
  totalPoints: number
}

const BLANK: (number | string | null)[] = [null, null, null, null]
const fmt = (n: number) => n.toLocaleString('en-US')

class App extends Component<{}, BridgeState> {
  // Bumped whenever a game ends or restarts, so stale timers stop themselves
  gen = 0
  problem: number[] = [0, 0, 0, 0]
  answerStart = 0
  raf = 0
  gameScore = 0
  solved = 0
  attempts = 0
  lives = LIVES
  limit = ENDLESS_START_MS
  clock = TIMED_TOTAL_MS

  state: BridgeState = {
    mode: 'endless',
    running: false,
    phase: 'idle',
    shown: BLANK,
    outcome: 'neutral',
    score: 0,
    lastPoints: null,
    lives: LIVES,
    breakIndex: -1,
    attempts: 0,
    problemLimitMs: ENDLESS_START_MS,
    limitMs: ENDLESS_START_MS,
    remainingMs: ENDLESS_START_MS,
    clockMs: TIMED_TOTAL_MS,
    penaltyFlash: false,
    shaking: false,
    showLeaderboard: false,
    showHelp: false,
    result: null,
    correctAnswers: 0,
    incorrectAnswers: 0,
    totalPoints: 0,
  }

  constructor(props: {}) {
    super(props)
    this.keydown = this.keydown.bind(this)
    this.tick = this.tick.bind(this)
    this.startGame = this.startGame.bind(this)
    this.restart = this.restart.bind(this)
    this.submit = this.submit.bind(this)
    this.clearStats = this.clearStats.bind(this)
  }

  componentDidMount() {
    document.addEventListener('keydown', this.keydown, false)
  }

  componentWillUnmount() {
    document.removeEventListener('keydown', this.keydown, false)
    this.gen++
    cancelAnimationFrame(this.raf)
  }

  delay(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  // Randomly deal 13 cards to 4 players
  getProblem(): number[] {
    const numbers = [0, 0, 0, 0]
    for (let i = 0; i < 13; i++) numbers[Math.floor(Math.random() * 4)]++
    // Keep answers to a single digit (0-9); reroll the ~1 in 7,900 deals where it's 10+
    if (numbers[3] > 9) return this.getProblem()
    return numbers
  }

  // 0 at the floor, 1 at the starting limit
  endlessProgress() {
    return (this.limit - ENDLESS_FLOOR_MS) / (ENDLESS_START_MS - ENDLESS_FLOOR_MS)
  }

  revealMs() {
    return this.state.mode === 'endless' ? Math.round(80 + this.endlessProgress() * 220) : TIMED_REVEAL_MS
  }

  startGame() {
    this.gen++
    cancelAnimationFrame(this.raf)
    const g = this.gen
    this.gameScore = 0
    this.solved = 0
    this.attempts = 0
    this.lives = LIVES
    this.limit = ENDLESS_START_MS
    this.clock = TIMED_TOTAL_MS
    track('game_started', { mode: this.state.mode })
    this.setState({
      running: true, phase: 'reveal', shown: BLANK, outcome: 'neutral', score: 0, lastPoints: null,
      lives: LIVES, breakIndex: -1, attempts: 0, problemLimitMs: ENDLESS_START_MS, limitMs: ENDLESS_START_MS,
      remainingMs: ENDLESS_START_MS, clockMs: TIMED_TOTAL_MS, penaltyFlash: false, shaking: false,
    }, () => this.nextProblem(g))
  }

  restart() {
    this.gen++
    cancelAnimationFrame(this.raf)
    this.setState({
      running: false, phase: 'idle', shown: BLANK, outcome: 'neutral', score: 0, lastPoints: null,
      lives: LIVES, breakIndex: -1, attempts: 0, penaltyFlash: false, shaking: false,
    })
  }

  async nextProblem(g: number) {
    this.problem = this.getProblem()
    const reveal = this.revealMs()
    this.setState({
      shown: BLANK, outcome: 'neutral', phase: 'reveal', penaltyFlash: false,
      problemLimitMs: this.limit, remainingMs: this.limit, limitMs: this.limit,
    })
    for (let i = 0; i < 3; i++) {
      this.setState(s => ({ shown: s.shown.map((v, j) => (j === i ? this.problem[i] : v)) }))
      await this.delay(reveal)
      if (g !== this.gen) return
    }
    this.setState(s => ({ shown: s.shown.map((v, j) => (j === 3 ? '?' : v)), phase: 'answering' }))
    this.answerStart = performance.now()
    this.tick(g)
  }

  // Runs every frame while a problem waits for an answer
  tick(g: number) {
    if (g !== this.gen) return
    const elapsed = performance.now() - this.answerStart
    if (this.state.mode === 'endless') {
      const remaining = this.limit - elapsed
      if (remaining <= 0) { this.timeout(g); return }
      this.setState({ remainingMs: remaining })
    } else {
      const remaining = this.clock - elapsed
      if (remaining <= 0) { this.timeUp(g); return }
      this.setState({ clockMs: remaining })
    }
    this.raf = requestAnimationFrame(() => this.tick(g))
  }

  async submit(value: number) {
    if (this.state.phase !== 'answering') return
    cancelAnimationFrame(this.raf)
    const g = this.gen
    const elapsed = Math.round(performance.now() - this.answerStart)
    const correct = value === this.problem[3]
    const points = correct ? pointsFor(elapsed) : 0
    const endless = this.state.mode === 'endless'
    const wasLimit = this.limit
    this.gameScore += points
    this.attempts++
    if (correct) this.solved++
    let penalty = false
    if (endless) {
      if (correct) this.limit = Math.max(ENDLESS_FLOOR_MS, this.limit * ENDLESS_DECAY)
    } else {
      this.clock -= elapsed
      if (!correct) { this.clock -= TIMED_PENALTY_MS; penalty = true }
      this.clock = Math.max(0, this.clock)
    }
    track('problem_answered', { correct: correct ? 'yes' : 'no', time_bucket: timeBucket(elapsed), mode: this.state.mode })
    this.setState(s => ({
      phase: 'feedback',
      shown: s.shown.map((v, j) => (j === 3 ? value : v)),
      outcome: correct ? 'correct' : 'wrong',
      score: this.gameScore,
      lastPoints: points,
      attempts: this.attempts,
      remainingMs: Math.max(0, wasLimit - elapsed),
      limitMs: this.limit,
      clockMs: this.clock,
      penaltyFlash: penalty,
      correctAnswers: s.correctAnswers + (correct ? 1 : 0),
      incorrectAnswers: s.incorrectAnswers + (correct ? 0 : 1),
      totalPoints: s.totalPoints + points,
    }))
    if (endless && !correct) {
      this.loseLife()
      await this.delay(LIFE_LOST_PAUSE_MS)
    } else {
      await this.delay(endless ? 150 + this.endlessProgress() * 350 : TIMED_FEEDBACK_MS)
    }
    if (g !== this.gen) return
    this.continueOrEnd(g)
  }

  // Endless: ran out of time on this problem
  async timeout(g: number) {
    cancelAnimationFrame(this.raf)
    this.attempts++
    this.setState(s => ({
      phase: 'feedback',
      shown: s.shown.map((v, j) => (j === 3 ? this.problem[3] : v)),
      outcome: 'wrong',
      lastPoints: 0,
      attempts: this.attempts,
      remainingMs: 0,
      incorrectAnswers: s.incorrectAnswers + 1,
    }))
    track('problem_answered', { correct: 'timeout', time_bucket: 'timeout', mode: 'endless' })
    this.loseLife()
    await this.delay(LIFE_LOST_PAUSE_MS)
    if (g !== this.gen) return
    this.continueOrEnd(g)
  }

  // Timed: the clock hit zero while waiting for an answer
  async timeUp(g: number) {
    cancelAnimationFrame(this.raf)
    this.clock = 0
    this.setState({ clockMs: 0, phase: 'feedback' })
    await this.delay(500)
    if (g !== this.gen) return
    this.endGame()
  }

  loseLife() {
    this.lives--
    this.setState({ lives: this.lives, breakIndex: this.lives, shaking: true })
    setTimeout(() => this.setState({ shaking: false }), 800)
  }

  continueOrEnd(g: number) {
    const over = this.state.mode === 'endless' ? this.lives <= 0 : this.clock <= 0
    if (over) this.endGame()
    else this.nextProblem(g)
  }

  endGame() {
    this.gen++
    const result: GameResult = { mode: this.state.mode, score: this.gameScore, solved: this.solved }
    track('game_finished', { mode: result.mode, score: result.score, solved: result.solved })
    this.setState({ running: false, phase: 'idle', showLeaderboard: true, result })
  }

  clearStats() {
    track('stats_cleared')
    this.setState({ correctAnswers: 0, incorrectAnswers: 0, totalPoints: 0 })
  }

  keydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const s = this.state
    if (s.showLeaderboard || s.showHelp) return
    const target = event.target as HTMLElement
    if (target && target.tagName === 'INPUT') return
    if (event.key === 'Enter' && !s.running) { this.startGame(); return }
    if (event.key === 'Escape' && s.running) { this.restart(); return }
    if (s.phase !== 'answering') return
    const key = event.key.toLowerCase()
    // Number row and numpad both report '0'-'9'
    if (key.length === 1 && key >= '0' && key <= '9') this.submit(Number(key))
  }

  render() {
    const s = this.state
    const endless = s.mode === 'endless'
    const answered = s.correctAnswers + s.incorrectAnswers

    let lineWidth = 0
    let lineColor = '#a366ff'
    if (s.running) {
      if (endless) {
        const pct = Math.max(0, Math.min(1, s.remainingMs / s.problemLimitMs))
        lineWidth = pct * 100
        lineColor = `hsl(${Math.round(pct * 120)}, 70%, 50%)`
      } else {
        lineWidth = Math.max(0, s.clockMs / TIMED_TOTAL_MS) * 100
        if (s.penaltyFlash) lineColor = '#e5534b'
      }
    }

    return (
      <div className={'app' + (s.shaking ? ' shake' : '')}>
        {s.shaking && <div className="flash" />}
        <header className="header">
          <h1><span className="t1">Basta Bridge</span><span className="sep"> | </span><span className="t2">Counting Game</span></h1>
          <div className="header-right">
            <div className="score-box">
              <div className="score-label">Score</div>
              <div className="score-value">{fmt(s.score)}</div>
            </div>
            <button className="pill" onClick={() => this.setState({ showLeaderboard: true, result: null })} aria-label="Leaderboard">
              <span aria-hidden="true">🏆</span><span className="pill-label"> Leaderboard</span>
            </button>
          </div>
        </header>

        <main className="game">
          <div className="info">
            {s.running && endless && (
              <div className="info-row">
                <span className="info-side">{s.attempts} answered</span>
                <div className="hearts">
                  {[0, 1, 2].map(i => {
                    const lost = i >= s.lives
                    return (
                      <div key={i} className="hrt">
                        <span className="ghost">♥</span>
                        {!lost && <span className="red">♥</span>}
                        {lost && i === s.breakIndex && <><span className="half l">♥</span><span className="half r">♥</span></>}
                      </div>
                    )
                  })}
                </div>
                <span className="info-side right">Limit {(s.limitMs / 1000).toFixed(1)} s</span>
              </div>
            )}
            {s.running && !endless && (
              <div className="clock">
                <div className="clock-label">Time left</div>
                <div className="clock-time">{(s.clockMs / 1000).toFixed(1)}</div>
                {s.penaltyFlash && <div className="penalty" key={s.attempts}>−3.0 s</div>}
              </div>
            )}
          </div>

          <div className="numbers">
            {s.shown.map((n, i) => (
              <div key={i} className={'number-box ' + s.outcome}>{n}</div>
            ))}
          </div>

          <div className="track">
            <div className="fill" style={{ width: lineWidth + '%', background: lineColor }} />
          </div>

          <div className="answers">
            {Array.from({ length: 10 }, (_, key) => (
              <button key={key} className="answer-button" disabled={s.phase !== 'answering'} onClick={() => this.submit(key)}>
                {key}
              </button>
            ))}
          </div>

          <div className={'last ' + (s.lastPoints === 0 ? 'wrong' : 'correct')}>
            {s.lastPoints === null ? '' : '+' + fmt(s.lastPoints)}
          </div>

          <div className="bottom">
            {!s.running && (
              <div className="seg">
                {(['endless', 'timed'] as Mode[]).map(m => (
                  <button key={m} className={'seg-btn' + (s.mode === m ? ' seg-on' : '')} onClick={() => this.setState({ mode: m })}>
                    {m === 'endless' ? 'Endless' : 'Timed'}
                  </button>
                ))}
              </div>
            )}
            <button className="play" onClick={s.running ? this.restart : this.startGame}>
              {s.running ? '↻ Restart' : '▶ Play'}
            </button>
            <div className="small-row">
              <button className="outline-pill" onClick={() => this.setState({ showHelp: true })}><span>How to play</span></button>
              <button className="outline-pill" disabled={s.running || answered === 0} onClick={this.clearStats}><span>Clear stats</span></button>
            </div>
          </div>

          <div className="stats">
            <div className="stat"><span>Correct</span><b>{s.correctAnswers}</b></div>
            <div className="stat"><span>Incorrect</span><b>{s.incorrectAnswers}</b></div>
            <div className="stat"><span>Accuracy</span><b>{answered === 0 ? 'N/A' : (100 * s.correctAnswers / answered).toFixed(1) + '%'}</b></div>
            <div className="stat"><span>Total points</span><b>{fmt(s.totalPoints)}</b></div>
            <div className="stat"><span>Average</span><b>{answered === 0 ? 'N/A' : fmt(Math.round(s.totalPoints / answered))}</b></div>
          </div>
        </main>

        {s.showLeaderboard && (
          <LeaderboardModal
            result={s.result}
            onClose={() => this.setState({ showLeaderboard: false, result: null })}
            onPlayAgain={() => this.setState({ showLeaderboard: false, result: null }, this.startGame)}
          />
        )}
        {s.showHelp && <HowToPlay onClose={() => this.setState({ showHelp: false })} />}
      </div>
    );
  }
}

export default App;
