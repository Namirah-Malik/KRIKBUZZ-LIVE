import type { BallRecord } from '../hooks/useMatchSocket'

export const MAX_VISIBLE_BALLS = 50

interface BallFeedProps {
  balls: BallRecord[]
}

function formatOutcome(ball: BallRecord): string {
  if (ball.isWicket) {
    return ball.wicketType ? `WICKET (${ball.wicketType})` : 'WICKET'
  }
  switch (ball.extrasType) {
    case 'WIDE':
      return `WIDE (+${ball.extrasRuns})`
    case 'NOBALL':
      return `NO BALL (+${ball.extrasRuns})`
    case 'BYE':
      return `${ball.extrasRuns} BYE`
    case 'LEGBYE':
      return `${ball.extrasRuns} LEG BYE`
    case 'NONE':
    default:
      if (ball.runsBatter === 0) return 'DOT'
      return `${ball.runsBatter} ${ball.runsBatter === 1 ? 'run' : 'runs'}`
  }
}

/**
 * Displays the most recent balls newest-first, capped at `MAX_VISIBLE_BALLS` (50)
 * as a deliberate performance choice so an always-running demo match with thousands
 * of historical balls does not bloat the DOM.
 */
export function BallFeed({ balls }: BallFeedProps) {
  if (balls.length === 0) {
    return (
      <section
        aria-label="Ball by ball feed"
        className="w-full rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm"
      >
        <h2 className="text-base font-semibold text-slate-900">Ball-by-Ball</h2>
        <p className="mt-2 text-sm text-slate-600">Match hasn't started yet</p>
      </section>
    )
  }

  const visibleBalls = balls.slice(-MAX_VISIBLE_BALLS).reverse()

  return (
    <section
      aria-label="Ball by ball feed"
      className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-base font-semibold text-slate-900">Ball-by-Ball</h2>
        <span className="text-xs text-slate-500">
          Latest {visibleBalls.length}
        </span>
      </div>

      <ul className="space-y-2.5">
        {visibleBalls.map((ball) => {
          const outcome = formatOutcome(ball)
          return (
            <li
              key={ball.seq}
              data-testid="ball-item"
              data-wicket={ball.isWicket ? 'true' : 'false'}
              className={
                ball.isWicket
                  ? 'animate-fade-slide-in rounded-lg border-l-4 border-red-600 bg-red-50 p-3 text-red-950 transition-colors duration-150'
                  : 'animate-fade-slide-in rounded-lg border border-slate-100 bg-slate-50 p-3 text-slate-900 transition-colors duration-150'
              }
            >
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-mono text-xs font-semibold text-slate-600">
                  {ball.overNumber}.{ball.ballInOver}
                </span>
                <span
                  className={
                    ball.isWicket
                      ? 'rounded bg-red-700 px-2 py-0.5 text-xs font-bold text-white'
                      : 'rounded bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-800'
                  }
                >
                  {outcome}
                </span>
              </div>

              <p className="mt-1 text-sm font-medium">
                {ball.bowler} to {ball.batsman}
              </p>

              {ball.commentary !== null && ball.commentary.trim() !== '' ? (
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {ball.commentary}
                </p>
              ) : (
                <p className="mt-1 text-xs italic text-slate-400">
                  Commentary incoming...
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
