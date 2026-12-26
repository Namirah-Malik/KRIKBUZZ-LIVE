import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { LeaderboardEntry } from '../hooks/useLeaderboard'
import { Leaderboard } from './Leaderboard'

const sampleEntries: LeaderboardEntry[] = [
  { userId: 'u1', name: 'Alice', totalPoints: 23, rank: 1 },
  { userId: 'u2', name: 'Bob', totalPoints: 13, rank: 2 },
  { userId: 'u3', name: 'Charlie', totalPoints: 10, rank: 3 },
  { userId: 'u4', name: 'Dana', totalPoints: 3, rank: 4 },
]

describe('Leaderboard', () => {
  afterEach(() => {
    cleanup()
  })

  it('6. renders top 3 ranked entries with visually distinct treatment', () => {
    render(
      <Leaderboard leaderboard={sampleEntries} isLoading={false} error={null} />
    )

    const rows = screen.getAllByTestId('leaderboard-row')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toHaveAttribute('data-top3', 'true')
    expect(rows[1]).toHaveAttribute('data-top3', 'true')
    expect(rows[2]).toHaveAttribute('data-top3', 'true')
    expect(rows[3]).toHaveAttribute('data-top3', 'false')
    expect(rows[0].className).toContain('bg-amber-50')
  })

  it('7. highlights the current authenticated user row when userId matches', () => {
    render(
      <Leaderboard
        leaderboard={sampleEntries}
        isLoading={false}
        error={null}
        currentUserId="u4"
      />
    )

    const rows = screen.getAllByTestId('leaderboard-row')
    expect(rows[3]).toHaveAttribute('data-current-user', 'true')
    expect(rows[3].className).toContain('bg-blue-50')
    expect(rows[3]).toHaveTextContent('Dana(You)')
    expect(rows[0]).toHaveAttribute('data-current-user', 'false')
  })

  it('8. renders loading and empty states correctly after restyle', () => {
    const { rerender } = render(
      <Leaderboard leaderboard={[]} isLoading={true} error={null} />
    )
    expect(screen.getByText('Loading leaderboard...')).toBeInTheDocument()

    rerender(<Leaderboard leaderboard={[]} isLoading={false} error={null} />)
    expect(screen.getByText('No scores yet')).toBeInTheDocument()
  })
})
