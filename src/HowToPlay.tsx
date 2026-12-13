import React from 'react'

export default function HowToPlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="card" onMouseDown={e => e.stopPropagation()}>
        <h2 className="card-title">How to play</h2>
        <p className="help">
          Thirteen cards are dealt to four players. You see how many cards the first three players hold.
          Work out the fourth: 13 minus the three numbers.
        </p>
        <p className="help">
          Press the number on screen. The faster a correct answer, the more points, up to 10,000.
        </p>
        <p className="help desktop-only">
          You can also use the keyboard: the number row or numpad, 0 to 9.
        </p>
        <p className="help"><b>Endless:</b> three lives. You get 3 seconds per problem, and the time shrinks with every correct answer.
          A wrong answer or running out of time costs a life.</p>
        <p className="help"><b>Timed:</b> 30 seconds on the clock, which runs only while you're answering.
          A wrong answer scores nothing and costs 3 seconds.</p>
        <div className="card-actions">
          <button type="button" className="btn-solid" onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>
  )
}
