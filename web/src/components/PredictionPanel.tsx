import { useEffect, useState, type FormEvent } from 'react'
import type { BallRecord } from '../hooks/useMatchSocket'

export type WireBucket = '0-5' | '6-10' | '11+'

interface SubmittedPrediction {
  id: string
  innings: number
  overNumber: number
  bucket: WireBucket
}

interface PredictionPanelProps {
  matchId: string
  currentInnings: number
  balls: BallRecord[]
  token: string
  onRequireAuth?: () => void
  /** Optional override (mainly for testing proactive lock when a ball exists for targetOver). */
  targetOverOverride?: number
}

const BUCKETS: readonly WireBucket[] = ['0-5', '6-10', '11+']

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

/**
 * Determines the next predictable 0-indexed over for `currentInnings` using
 * the exact same rule as the backend's lock check (M3.1):
 * - An over is locked as soon as ANY ball exists for `(innings, overNumber)`.
 * - If no balls exist yet in `currentInnings`, over 0 is open.
 * - Otherwise, the highest recorded over has started, so `maxOver + 1` is open.
 */
export function getNextPredictableOver(
  balls: BallRecord[],
  currentInnings: number
): number {
  const inningsBalls = balls.filter((b) => b.innings === currentInnings)
  if (inningsBalls.length === 0) return 0
  let maxOver = 0
  for (const b of inningsBalls) {
    if (b.overNumber > maxOver) maxOver = b.overNumber
  }
  return maxOver + 1
}

export function PredictionPanel({
  matchId,
  currentInnings,
  balls,
  token,
  onRequireAuth,
  targetOverOverride,
}: PredictionPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<WireBucket>('6-10')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<SubmittedPrediction[]>([])

  useEffect(() => {
    if (!token.trim()) {
      setConfirmation(null)
      setError(null)
      setHistory([])
    }
  }, [token])

  const targetOver =
    targetOverOverride ?? getNextPredictableOver(balls, currentInnings)

  const isOverLocked = balls.some(
    (b) => b.innings === currentInnings && b.overNumber === targetOver
  )

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isOverLocked || isSubmitting) return

    setConfirmation(null)
    setError(null)

    if (!token.trim()) {
      setError('Please paste a dev token above to submit a prediction.')
      return
    }

    setIsSubmitting(true)
    try {
      const res = await fetch(
        `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/predictions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token.trim()}`,
          },
          body: JSON.stringify({
            innings: currentInnings,
            over: targetOver,
            bucket: selectedBucket,
          }),
        }
      )

      const data = (await res.json().catch(() => ({}))) as {
        id?: string
        innings?: number
        overNumber?: number
        bucket?: WireBucket
        error?: string
      }

      if (res.status === 401) {
        setError('Please paste a valid dev token above to predict.')
        return
      }

      if (res.status === 409) {
        // Preserve the distinct backend messages ("already predicted" vs "over already started")
        setError(data.error ?? 'Prediction conflict')
        return
      }

      if (!res.ok) {
        setError(data.error ?? `Failed to submit prediction (${res.status})`)
        return
      }

      setConfirmation(`Prediction locked in for over ${targetOver}`)
      if (data.id && data.bucket !== undefined && data.overNumber !== undefined) {
        setHistory((prev) => [
          {
            id: data.id!,
            innings: data.innings ?? currentInnings,
            overNumber: data.overNumber!,
            bucket: data.bucket!,
          },
          ...prev,
        ])
      }
    } catch {
      setError('Network error submitting prediction')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section
      aria-label="Over predictions"
      className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          Predict Next Over
        </h2>
        <span className="text-xs font-medium text-slate-500">
          Innings {currentInnings} • Over {targetOver}
        </span>
      </div>

      {!token.trim() ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-slate-100 p-3 text-sm font-medium text-slate-700">
            Log in to predict
          </p>
          <div className="grid grid-cols-3 gap-2">
            {BUCKETS.map((bucket) => (
              <button
                key={bucket}
                type="button"
                onClick={() => onRequireAuth?.()}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 transition-colors duration-150 hover:border-emerald-500 hover:bg-emerald-50"
              >
                {bucket}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {isOverLocked ? (
            <p className="rounded-lg bg-slate-100 p-3 text-sm font-medium text-slate-700">
              Predictions locked for this over
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <fieldset>
                <legend className="mb-1.5 text-xs font-medium text-slate-600">
                  Runs in Over {targetOver}
                </legend>
                <div className="grid grid-cols-3 gap-2">
                  {BUCKETS.map((bucket) => {
                    const active = selectedBucket === bucket
                    return (
                      <button
                        key={bucket}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedBucket(bucket)}
                        className={
                          active
                            ? 'min-h-[40px] rounded-lg border-2 border-slate-900 bg-slate-900 px-3 py-2 text-sm font-semibold text-white'
                            : 'min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50'
                        }
                      >
                        {bucket}
                      </button>
                    )
                  })}
                </div>
              </fieldset>

              <button
                type="submit"
                disabled={isSubmitting || isOverLocked}
                className="min-h-[42px] w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {isSubmitting ? 'Locking in...' : `Lock Prediction (${selectedBucket})`}
              </button>
            </form>
          )}

          {confirmation && (
            <p role="status" className="mt-2.5 text-sm font-medium text-emerald-700">
              {confirmation}
            </p>
          )}

          {error && (
            <p role="alert" className="mt-2.5 text-sm font-medium text-red-600">
              {error}
            </p>
          )}

          {history.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Your Predictions
              </h3>
              <ul className="space-y-1 text-xs text-slate-700">
                {history.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5"
                  >
                    <span>
                      Innings {item.innings} • Over {item.overNumber}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {item.bucket}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}
