import type { BallRecord } from '../hooks/useMatchSocket'

export interface BatterStats {
  name: string
  runs: number
  balls: number
  fours: number
  sixes: number
}

export interface BowlerStats {
  name: string
  oversDisplay: string
  runsConceded: number
  wickets: number
  economy: number
}

export interface CurrentPlayersState {
  striker: BatterStats | null
  nonStriker: BatterStats | null
  bowler: BowlerStats | null
}

function emptyBatter(name: string): BatterStats {
  return { name, runs: 0, balls: 0, fours: 0, sixes: 0 }
}

/**
 * Derives current striker, non-striker, and bowler stats for `currentInnings`
 * from the recorded `balls` array.
 *
 * Conventions:
 * - Batsman `balls` counts legal deliveries only (`isLegal === true`), matching
 *   standard cricket convention where wides/no-balls are not balls faced.
 * - Bowler `runsConceded` includes `runsBatter` + `WIDE`/`NOBALL` extras;
 *   `BYE` and `LEGBYE` are excluded per cricket convention.
 * - Strike rotates after odd runs (`runsBatter` + bye/legbye runs) AND at the
 *   end of each over (`isLegal && ballInOver === 6`). When a wicket falls,
 *   the dismissed striker vacates their end until the next batter faces a ball.
 */
export function deriveCurrentPlayers(
  balls: BallRecord[],
  currentInnings: number
): CurrentPlayersState {
  const inningsBalls = balls
    .filter((b) => b.innings === currentInnings)
    .sort((a, b) => a.seq - b.seq)

  if (inningsBalls.length === 0) {
    return { striker: null, nonStriker: null, bowler: null }
  }

  const batterMap = new Map<string, BatterStats>()
  const bowlerMap = new Map<
    string,
    { legalBalls: number; runsConceded: number; wickets: number }
  >()

  let strikerName: string | null = null
  let nonStrikerName: string | null = null

  for (const ball of inningsBalls) {
    // Place the recorded batsman at the striker's end for this delivery.
    if (ball.batsman !== strikerName) {
      if (ball.batsman === nonStrikerName) {
        nonStrikerName = strikerName
        strikerName = ball.batsman
      } else {
        if (strikerName !== null && nonStrikerName === null) {
          nonStrikerName = strikerName
        }
        strikerName = ball.batsman
      }
    }

    // Accumulate batting stats (legal deliveries count as balls faced).
    const bat = batterMap.get(ball.batsman) ?? emptyBatter(ball.batsman)
    bat.runs += ball.runsBatter
    if (ball.isLegal) {
      bat.balls += 1
    }
    if (ball.extrasType === 'NONE') {
      if (ball.runsBatter === 4) bat.fours += 1
      if (ball.runsBatter === 6) bat.sixes += 1
    }
    batterMap.set(ball.batsman, bat)

    // Accumulate bowling stats (exclude BYE / LEGBYE from bowler's runs conceded).
    const bowl = bowlerMap.get(ball.bowler) ?? {
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
    }
    bowl.runsConceded += ball.runsBatter
    if (ball.extrasType === 'WIDE' || ball.extrasType === 'NOBALL') {
      bowl.runsConceded += ball.extrasRuns
    }
    if (ball.isLegal) {
      bowl.legalBalls += 1
    }
    if (ball.isWicket) {
      bowl.wickets += 1
    }
    bowlerMap.set(ball.bowler, bowl)

    // Post-delivery strike rotation.
    if (ball.isWicket) {
      strikerName = null
    } else {
      const runningExtras =
        ball.extrasType === 'BYE' || ball.extrasType === 'LEGBYE'
          ? ball.extrasRuns
          : 0
      const oddRuns = (ball.runsBatter + runningExtras) % 2 === 1
      if (oddRuns) {
        ;[strikerName, nonStrikerName] = [nonStrikerName, strikerName]
      }
    }

    // End-of-over strike rotation (6th legal ball of an over).
    if (ball.isLegal && ball.ballInOver === 6) {
      ;[strikerName, nonStrikerName] = [nonStrikerName, strikerName]
    }
  }

  const lastBall = inningsBalls[inningsBalls.length - 1]
  const rawBowler = bowlerMap.get(lastBall.bowler)!
  const oversDisplay = `${Math.floor(rawBowler.legalBalls / 6)}.${rawBowler.legalBalls % 6}`
  const economy =
    rawBowler.legalBalls === 0
      ? 0
      : Number(
          (rawBowler.runsConceded / (rawBowler.legalBalls / 6)).toFixed(2)
        )

  return {
    striker: strikerName ? (batterMap.get(strikerName) ?? null) : null,
    nonStriker: nonStrikerName ? (batterMap.get(nonStrikerName) ?? null) : null,
    bowler: {
      name: lastBall.bowler,
      oversDisplay,
      runsConceded: rawBowler.runsConceded,
      wickets: rawBowler.wickets,
      economy,
    },
  }
}

interface CurrentPlayersStripProps {
  balls: BallRecord[]
  currentInnings: number
}

export function CurrentPlayersStrip({
  balls,
  currentInnings,
}: CurrentPlayersStripProps) {
  const { striker, nonStriker, bowler } = deriveCurrentPlayers(
    balls,
    currentInnings
  )

  if (!striker && !nonStriker && !bowler) {
    return null
  }

  return (
    <section
      aria-label="Current players"
      className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-3"
    >
      <div
        data-testid="striker-card"
        className="rounded-xl border border-emerald-200 bg-white p-3 shadow-sm"
      >
        <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
          On Strike *
        </p>
        {striker ? (
          <>
            <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
              {striker.name}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                {striker.runs}
              </span>{' '}
              ({striker.balls}) • 4s:{striker.fours} 6s:{striker.sixes}
            </p>
          </>
        ) : (
          <p className="mt-1 text-xs text-slate-500">New batter incoming</p>
        )}
      </div>

      <div
        data-testid="non-striker-card"
        className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
      >
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Non-Striker
        </p>
        {nonStriker ? (
          <>
            <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
              {nonStriker.name}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                {nonStriker.runs}
              </span>{' '}
              ({nonStriker.balls}) • 4s:{nonStriker.fours} 6s:{nonStriker.sixes}
            </p>
          </>
        ) : (
          <p className="mt-1 text-xs text-slate-500">Waiting for partner</p>
        )}
      </div>

      <div
        data-testid="bowler-card"
        className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
      >
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Now Bowling
        </p>
        {bowler ? (
          <>
            <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
              {bowler.name}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600">
              {bowler.oversDisplay} ov • {bowler.wickets}-{bowler.runsConceded}{' '}
              • Econ {bowler.economy.toFixed(2)}
            </p>
          </>
        ) : (
          <p className="mt-1 text-xs text-slate-500">—</p>
        )}
      </div>
    </section>
  )
}
