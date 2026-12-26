import type { MatchSummary } from '../hooks/useMatch'
import type { ConnectionStatus } from '../hooks/useMatchSocket'

interface MatchHeaderProps {
  match: MatchSummary
  connectionStatus: ConnectionStatus
  lastError?: string | null
}

const STATUS_CONFIG: Record<
  ConnectionStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  open: {
    label: 'Live',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-950 text-emerald-200 border-emerald-700',
  },
  connecting: {
    label: 'Connecting...',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-950 text-amber-200 border-amber-700',
  },
  reconnecting: {
    label: 'Reconnecting...',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-950 text-amber-200 border-amber-700',
  },
  closed: {
    label: 'Disconnected',
    dotClass: 'bg-red-500',
    badgeClass: 'bg-red-950 text-red-200 border-red-700',
  },
}

export function MatchHeader({
  match,
  connectionStatus,
  lastError,
}: MatchHeaderProps) {
  const statusInfo = STATUS_CONFIG[connectionStatus]

  return (
    <header className="w-full rounded-xl bg-slate-900 p-4 text-white shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Innings {match.currentInnings}
          </p>
          <h1 className="text-lg font-bold leading-snug text-white sm:text-xl">
            {match.teamA} vs {match.teamB}
          </h1>
        </div>

        <span
          role="status"
          aria-label={`Connection status: ${statusInfo.label}`}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusInfo.badgeClass}`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${statusInfo.dotClass}`}
          />
          <span>{statusInfo.label}</span>
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-800 pt-3">
        <p className="text-3xl font-extrabold tracking-tight text-white">
          {match.scoreboard.totalRuns}/{match.scoreboard.wickets}
        </p>
        <div className="flex items-center gap-3 text-xs text-slate-300 sm:text-sm">
          <span>Overs {match.scoreboard.oversDisplay}</span>
          <span aria-hidden="true">•</span>
          <span>RR {match.scoreboard.runRate.toFixed(2)}</span>
        </div>
      </div>

      {connectionStatus === 'closed' && lastError && (
        <p className="mt-2 text-xs text-red-300">{lastError}</p>
      )}
    </header>
  )
}
