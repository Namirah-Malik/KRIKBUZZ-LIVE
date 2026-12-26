import { useEffect, useState } from 'react'

export interface LeaderboardEntry {
  userId: string
  name: string
  totalPoints: number
  rank: number
}

export interface UseLeaderboardResult {
  leaderboard: LeaderboardEntry[]
  isLoading: boolean
  error: string | null
}

const POLL_INTERVAL_MS = 7000

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

/**
 * Polls GET /api/matches/:id/leaderboard on a 7-second interval.
 *
 * Deliberate choice: leaderboard updates happen at most once per completed over
 * (~18s+ in the demo simulator), so lightweight HTTP polling is simpler and
 * avoids adding leaderboard events to the ball-stream WebSocket protocol.
 */
export function useLeaderboard(matchId: string): UseLeaderboardResult {
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setIsLoading(true)
    setError(null)

    const fetchLeaderboard = async () => {
      try {
        const res = await fetch(
          `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/leaderboard`
        )
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = (await res.json()) as { leaderboard?: LeaderboardEntry[] }
        if (!active) return
        setLeaderboard(Array.isArray(data.leaderboard) ? data.leaderboard : [])
        setError(null)
      } catch (err) {
        if (!active) return
        setError(err instanceof Error ? err.message : 'Failed to load leaderboard')
      } finally {
        if (active) {
          setIsLoading(false)
        }
      }
    }

    void fetchLeaderboard()
    const intervalId = setInterval(() => {
      void fetchLeaderboard()
    }, POLL_INTERVAL_MS)

    return () => {
      active = false
      clearInterval(intervalId)
    }
  }, [matchId])

  return { leaderboard, isLoading, error }
}
