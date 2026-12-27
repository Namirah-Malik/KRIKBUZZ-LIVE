import { useEffect, useRef, useState } from 'react'

interface InningsSummaryCardProps {
  matchId: string
  currentInnings: number
}

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

/**
 * Unobtrusive wrap-up card for the most recently completed innings (`currentInnings - 1`).
 * Fetches once on initial page load when `currentInnings > 1`, and retries lightly
 * (up to 3 attempts) when `currentInnings` advances live during the session.
 */
export function InningsSummaryCard({
  matchId,
  currentInnings,
}: InningsSummaryCardProps) {
  const completedInnings = currentInnings - 1
  const [summary, setSummary] = useState<string | null>(null)
  const [summaryInnings, setSummaryInnings] = useState<number | null>(null)
  const prevInningsRef = useRef<number | null>(null)

  useEffect(() => {
    const isLiveTransition =
      prevInningsRef.current !== null && currentInnings > prevInningsRef.current
    prevInningsRef.current = currentInnings

    if (completedInnings < 1) {
      setSummary(null)
      setSummaryInnings(null)
      return
    }

    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    const maxAttempts = isLiveTransition ? 3 : 1

    const fetchSummary = async () => {
      attempts += 1
      try {
        const res = await fetch(
          `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/innings/${completedInnings}/summary`
        )
        if (!res.ok) {
          if (res.status === 404 && attempts < maxAttempts && !cancelled) {
            retryTimer = setTimeout(fetchSummary, 3000)
          }
          return
        }
        const data = (await res.json()) as { summary?: string }
        if (!cancelled && data.summary) {
          setSummary(data.summary)
          setSummaryInnings(completedInnings)
        }
      } catch {
        // Non-critical nice-to-have card: fail silently.
      }
    }

    void fetchSummary()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [matchId, completedInnings])

  if (!summary || summaryInnings !== completedInnings) {
    return null
  }

  return (
    <section
      aria-label={`Innings ${summaryInnings} wrap-up`}
      className="rounded-xl border border-stone-200 bg-white/80 px-4 py-3 text-xs text-slate-700 shadow-xs"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold uppercase tracking-wide text-emerald-800">
          Innings {summaryInnings} wrap-up
        </span>
      </div>
      <p className="leading-relaxed text-slate-700">{summary}</p>
    </section>
  )
}
