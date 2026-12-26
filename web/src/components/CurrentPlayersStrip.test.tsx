import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { BallRecord } from '../hooks/useMatchSocket'
import {
  CurrentPlayersStrip,
  deriveCurrentPlayers,
} from './CurrentPlayersStrip'

function makeBall(
  seq: number,
  overrides: Partial<BallRecord> = {}
): BallRecord {
  return {
    seq,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6),
    ballInOver: ((seq - 1) % 6) + 1,
    batsman: 'Aarav Kulkarni',
    bowler: 'Liam Mercer',
    runsBatter: 0,
    extrasType: 'NONE',
    extrasRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    commentary: null,
    ...overrides,
  }
}

describe('CurrentPlayersStrip', () => {
  afterEach(() => {
    cleanup()
  })

  it('1. computes striker, non-striker, and bowler stats accurately from a known ball sequence', () => {
    // Hand-calculated sequence:
    // seq 1: Aarav scores 4 (NONE) -> Aarav 4(1) 4s:1, stays on strike
    // seq 2: Aarav scores 1 (NONE) -> Aarav 5(2) 4s:1, rotates to non-striker
    // seq 3: Rohan faces & scores 6 (NONE) -> Rohan 6(1) 6s:1, stays on strike
    // seq 4: Rohan faces wide (WIDE, 1 extra) -> Rohan still 6(1), Liam concedes +1 = 12 runs, 3 legal balls ("0.3")
    const balls: BallRecord[] = [
      makeBall(1, { batsman: 'Aarav Kulkarni', bowler: 'Liam Mercer', runsBatter: 4 }),
      makeBall(2, { batsman: 'Aarav Kulkarni', bowler: 'Liam Mercer', runsBatter: 1 }),
      makeBall(3, { batsman: 'Rohan Deshmukh', bowler: 'Liam Mercer', runsBatter: 6, ballInOver: 3 }),
      makeBall(4, {
        batsman: 'Rohan Deshmukh',
        bowler: 'Liam Mercer',
        runsBatter: 0,
        extrasType: 'WIDE',
        extrasRuns: 1,
        isLegal: false,
        ballInOver: 4,
      }),
    ]

    render(<CurrentPlayersStrip balls={balls} currentInnings={1} />)

    const striker = screen.getByTestId('striker-card')
    expect(striker).toHaveTextContent('Rohan Deshmukh')
    expect(striker).toHaveTextContent('6 (1)')
    expect(striker).toHaveTextContent('4s:0 6s:1')

    const nonStriker = screen.getByTestId('non-striker-card')
    expect(nonStriker).toHaveTextContent('Aarav Kulkarni')
    expect(nonStriker).toHaveTextContent('5 (2)')
    expect(nonStriker).toHaveTextContent('4s:1 6s:0')

    const bowler = screen.getByTestId('bowler-card')
    expect(bowler).toHaveTextContent('Liam Mercer')
    expect(bowler).toHaveTextContent('0.3 ov')
    expect(bowler).toHaveTextContent('0-12')
    expect(bowler).toHaveTextContent('Econ 24.00')
  })

  it('2a. rotates strike after an odd-run delivery', () => {
    const balls: BallRecord[] = [
      makeBall(1, { batsman: 'Aarav Kulkarni', runsBatter: 0 }),
      makeBall(2, { batsman: 'Aarav Kulkarni', runsBatter: 1 }),
    ]

    // After ball 2 (1 run), Aarav rotated to non-striker; striker is awaiting partner/next ball
    const state1 = deriveCurrentPlayers(balls, 1)
    expect(state1.nonStriker?.name).toBe('Aarav Kulkarni')
    expect(state1.striker).toBeNull()

    // Once Rohan faces ball 3 (dot), Rohan is striker and Aarav is non-striker;
    // then ball 4 (1 run by Rohan) rotates Aarav back onto strike.
    const withRohan: BallRecord[] = [
      ...balls,
      makeBall(3, { batsman: 'Rohan Deshmukh', runsBatter: 0 }),
      makeBall(4, { batsman: 'Rohan Deshmukh', runsBatter: 1 }),
    ]
    const state2 = deriveCurrentPlayers(withRohan, 1)
    expect(state2.striker?.name).toBe('Aarav Kulkarni')
    expect(state2.nonStriker?.name).toBe('Rohan Deshmukh')
  })

  it('2b. rotates strike at the end of an over (6th legal ball)', () => {
    const balls: BallRecord[] = [
      makeBall(1, { batsman: 'Aarav Kulkarni', runsBatter: 1, ballInOver: 1 }),
      makeBall(2, { batsman: 'Rohan Deshmukh', runsBatter: 0, ballInOver: 2 }),
      makeBall(3, { batsman: 'Rohan Deshmukh', runsBatter: 0, ballInOver: 3 }),
      makeBall(4, { batsman: 'Rohan Deshmukh', runsBatter: 0, ballInOver: 4 }),
      makeBall(5, { batsman: 'Rohan Deshmukh', runsBatter: 0, ballInOver: 5 }),
      makeBall(6, { batsman: 'Rohan Deshmukh', runsBatter: 0, ballInOver: 6 }),
    ]

    // Rohan faced ball 6 (dot), and end-of-over rotates Aarav onto strike for over 1
    const state = deriveCurrentPlayers(balls, 1)
    expect(state.striker?.name).toBe('Aarav Kulkarni')
    expect(state.nonStriker?.name).toBe('Rohan Deshmukh')
  })

  it('3. handles 0 or 1 ball recorded without crashing or showing undefined', () => {
    const { container, rerender } = render(
      <CurrentPlayersStrip balls={[]} currentInnings={1} />
    )
    expect(container.firstChild).toBeNull()

    rerender(
      <CurrentPlayersStrip
        balls={[makeBall(1, { batsman: 'Aarav Kulkarni', runsBatter: 4 })]}
        currentInnings={1}
      />
    )
    expect(screen.getByTestId('striker-card')).toHaveTextContent('Aarav Kulkarni')
    expect(screen.getByTestId('non-striker-card')).toHaveTextContent('Waiting for partner')
    expect(container.textContent).not.toMatch(/undefined/i)
  })

  it('4. economy rate handles zero legal overs bowled without NaN or Infinity', () => {
    const balls: BallRecord[] = [
      makeBall(1, {
        batsman: 'Aarav Kulkarni',
        bowler: 'Liam Mercer',
        runsBatter: 0,
        extrasType: 'WIDE',
        extrasRuns: 1,
        isLegal: false,
      }),
    ]

    const state = deriveCurrentPlayers(balls, 1)
    expect(state.bowler?.oversDisplay).toBe('0.0')
    expect(state.bowler?.economy).toBe(0)
    expect(Number.isNaN(state.bowler?.economy)).toBe(false)
    expect(Number.isFinite(state.bowler?.economy)).toBe(true)
  })
})
