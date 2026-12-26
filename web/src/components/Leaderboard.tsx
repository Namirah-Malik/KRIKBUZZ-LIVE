import type { LeaderboardEntry } from '../hooks/useLeaderboard'

interface LeaderboardProps {
  leaderboard: LeaderboardEntry[]
  isLoading: boolean
  error: string | null
  currentUserId?: string | null
}

export function Leaderboard({
  leaderboard,
  isLoading,
  error,
  currentUserId,
}: LeaderboardProps) {
  return (
    <section
      aria-label="Leaderboard"
      className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <h2 className="mb-3 text-base font-semibold text-slate-900">
        Leaderboard
      </h2>

      {isLoading ? (
        <p className="text-sm text-slate-500">Loading leaderboard...</p>
      ) : error ? (
        <p className="text-sm text-red-600">Leaderboard error: {error}</p>
      ) : leaderboard.length === 0 ? (
        <p className="text-sm text-slate-500">No scores yet</p>
      ) : (
        <ol className="space-y-2">
          {leaderboard.map((entry) => {
            const isTop3 = entry.rank <= 3
            const isCurrentUser =
              Boolean(currentUserId) && entry.userId === currentUserId

            return (
              <li
                key={entry.userId}
                data-testid="leaderboard-row"
                data-top3={isTop3 ? 'true' : 'false'}
                data-current-user={isCurrentUser ? 'true' : 'false'}
                className={[
                  'flex items-center justify-between rounded-lg px-3 py-2 text-sm',
                  isCurrentUser
                    ? 'bg-blue-50 ring-1 ring-blue-400'
                    : isTop3
                      ? 'bg-amber-50/70 border border-amber-200'
                      : 'bg-slate-50',
                ].join(' ')}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={
                      isTop3
                        ? 'inline-flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white'
                        : 'inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700'
                    }
                  >
                    {entry.rank}
                  </span>
                  <span className={isTop3 ? 'font-semibold text-slate-900' : 'text-slate-800'}>
                    {entry.name}
                    {isCurrentUser && (
                      <span className="ml-1.5 text-xs font-semibold text-blue-700">
                        (You)
                      </span>
                    )}
                  </span>
                </div>
                <span className="font-mono font-semibold text-slate-900">
                  {entry.totalPoints} pts
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
