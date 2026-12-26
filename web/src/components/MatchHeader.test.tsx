import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { MatchSummary } from '../hooks/useMatch'
import type { ConnectionStatus } from '../hooks/useMatchSocket'
import { MatchHeader } from './MatchHeader'

const sampleMatch: MatchSummary = {
  id: 'demo',
  status: 'LIVE',
  teamA: 'India',
  teamB: 'Australia',
  oversLimit: 20,
  currentInnings: 1,
  scoreboard: {
    totalRuns: 142,
    wickets: 4,
    legalBallsBowled: 99,
    oversDisplay: '16.3',
    runRate: 8.61,
  },
}

describe('MatchHeader', () => {
  afterEach(() => {
    cleanup()
  })

  it('1. renders team names, score, overs, innings, and run rate', () => {
    render(<MatchHeader match={sampleMatch} connectionStatus="open" />)

    expect(screen.getByRole('heading', { name: 'India vs Australia' })).toBeInTheDocument()
    expect(screen.getByText('Innings 1')).toBeInTheDocument()
    expect(screen.getByText('142/4')).toBeInTheDocument()
    expect(screen.getByText('Overs 16.3')).toBeInTheDocument()
    expect(screen.getByText('RR 8.61')).toBeInTheDocument()
  })

  it('2. reflects each of the 4 connectionStatus values with distinct accessible text', () => {
    const cases: Array<{ status: ConnectionStatus; expectedText: string }> = [
      { status: 'open', expectedText: 'Live' },
      { status: 'connecting', expectedText: 'Connecting...' },
      { status: 'reconnecting', expectedText: 'Reconnecting...' },
      { status: 'closed', expectedText: 'Disconnected' },
    ]

    for (const c of cases) {
      const { unmount } = render(
        <MatchHeader match={sampleMatch} connectionStatus={c.status} />
      )
      const badge = screen.getByRole('status')
      expect(badge).toHaveTextContent(c.expectedText)
      expect(badge).toHaveAttribute(
        'aria-label',
        `Connection status: ${c.expectedText}`
      )
      unmount()
    }
  })
})
