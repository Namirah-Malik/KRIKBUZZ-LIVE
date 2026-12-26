import { useCallback, useEffect, useState } from 'react'

export interface MatchScoreboard {
  totalRuns: number
  wickets: number
  legalBallsBowled: number
  oversDisplay: string
  runRate: number
}

export interface MatchSummary {
  id: string
  status: 'SCHEDULED' | 'LIVE' | 'COMPLETED'
  teamA: string
  teamB: string
  oversLimit: number
  currentInnings: number
  scoreboard: MatchScoreboard
}

export interface UseMatchResult {
  match: MatchSummary | null
  isLoading: boolean
  error: string | null
  retry: () => void
}

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

export function useMatch(
  matchId: string,
  liveBallCount = 0
): UseMatchResult {
  const [match, setMatch] = useState<MatchSummary | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  const retry = useCallback(() => {
    setIsLoading(true)
    setError(null)
    setReloadTick((t) => t + 1)
  }, [])

  useEffect(() => {
    let active = true

    const fetchMatch = async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/matches`)
        if (!res.ok) {
          throw new Error(`Failed to load match (HTTP ${res.status})`)
        }
        const data = (await res.json()) as { matches?: MatchSummary[] }
        const found = data.matches?.find((m) => m.id === matchId) ?? null
        if (!active) return
        if (!found) {
          setError(`Match "${matchId}" not found`)
          setMatch(null)
        } else {
          setMatch(found)
          setError(null)
        }
      } catch (err) {
        if (!active) return
        setError(
          err instanceof Error ? err.message : 'Unable to reach match server'
        )
      } finally {
        if (active) {
          setIsLoading(false)
        }
      }
    }

    void fetchMatch()

    return () => {
      active = false
    }
  }, [matchId, liveBallCount, reloadTick])

  return { match, isLoading, error, retry }
}
