import { useState } from 'react'
import { AskMatchPanel } from './components/AskMatchPanel'
import { AuthModal } from './components/AuthModal'
import { BallFeed } from './components/BallFeed'
import { ChatPanel } from './components/ChatPanel'
import { CurrentPlayersStrip } from './components/CurrentPlayersStrip'
import { InningsSummaryCard } from './components/InningsSummaryCard'
import { Leaderboard } from './components/Leaderboard'
import { MatchHeader } from './components/MatchHeader'
import { PredictionPanel } from './components/PredictionPanel'
import { AuthProvider, useAuth } from './context/AuthContext'
import { useLeaderboard } from './hooks/useLeaderboard'
import { useMatch } from './hooks/useMatch'
import { useMatchSocket } from './hooks/useMatchSocket'

const NAV_LINKS = [
  { href: '#match-centre', label: 'Match Centre' },
  { href: '#predictions', label: 'Predictions' },
  { href: '#fan-room', label: 'Fan Room' },
] as const

function MatchPage() {
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false)
  const { token, user, logout } = useAuth()
  const { balls, chatMessages, connectionStatus, lastError } =
    useMatchSocket('demo')
  const {
    match,
    isLoading: isMatchLoading,
    error: matchError,
    retry: retryMatch,
  } = useMatch('demo', balls.length)
  const {
    leaderboard,
    isLoading: isLeaderboardLoading,
    error: leaderboardError,
  } = useLeaderboard('demo')

  const openAuthModal = () => setIsAuthModalOpen(true)

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F7F3EC] text-slate-900">
      <nav
        aria-label="Primary navigation"
        className="sticky top-0 z-20 border-b border-stone-200 bg-[#F7F3EC]/95 backdrop-blur"
      >
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 px-3 py-2.5 lg:max-w-7xl lg:px-6">
          <div className="flex items-center gap-2">
            <svg
              aria-hidden="true"
              viewBox="0 0 32 32"
              fill="none"
              className="h-7 w-7 shrink-0"
            >
              <rect width="32" height="32" rx="8" fill="#059669" />
              <circle cx="16" cy="16" r="9.5" stroke="#FFFFFF" strokeWidth="2.2" />
              <path
                d="M8.5 18.5 L12.5 18.5 L14.5 12.5 L17.5 20.5 L19.5 15 L23.5 15"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="text-sm font-bold tracking-tight text-slate-900">
              Krikbuzz Live
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="inline-flex min-h-[36px] items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors duration-150 hover:bg-stone-200/70 hover:text-slate-900"
              >
                {link.label}
              </a>
            ))}

            {user ? (
              <div className="ml-1 flex items-center gap-2">
                <span className="text-xs font-medium text-slate-700">
                  Signed in as{' '}
                  <strong className="font-semibold text-slate-900">
                    {user.name}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={logout}
                  className="min-h-[34px] rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors duration-150 hover:bg-stone-100"
                >
                  Log out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="ml-1 min-h-[36px] rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors duration-150 hover:bg-emerald-700"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </nav>

      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-3 py-4 lg:grid lg:max-w-7xl lg:grid-cols-12 lg:items-start lg:gap-6 lg:px-6 lg:py-6">
        <div className="flex flex-col gap-5 lg:col-span-8">
          <section id="match-centre" className="scroll-mt-16 space-y-4">
            {isMatchLoading ? (
              <section
                aria-label="Loading match"
                className="w-full rounded-2xl bg-slate-900 p-5 text-white shadow-sm"
              >
                <p className="text-sm font-medium text-slate-200">
                  Loading live match...
                </p>
              </section>
            ) : matchError || !match ? (
              <section
                role="alert"
                className="w-full rounded-2xl border border-red-300 bg-red-50 p-4 text-red-900 shadow-sm"
              >
                <p className="text-sm font-semibold">Unable to load match</p>
                <p className="mt-1 text-xs text-red-700">
                  {matchError ?? 'Match data is unavailable'}
                </p>
                <button
                  type="button"
                  onClick={retryMatch}
                  className="mt-3 min-h-[40px] rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-red-800"
                >
                  Retry
                </button>
              </section>
            ) : (
              <>
                <MatchHeader
                  match={match}
                  connectionStatus={connectionStatus}
                  lastError={lastError}
                />
                <CurrentPlayersStrip
                  balls={balls}
                  currentInnings={match.currentInnings}
                />
                <InningsSummaryCard
                  matchId="demo"
                  currentInnings={match.currentInnings}
                />
                <div className="lg:hidden">
                  <AskMatchPanel matchId="demo" token={token ?? ''} />
                </div>
                <BallFeed balls={balls} />
              </>
            )}
          </section>
        </div>

        {/* Right sidebar on desktop (Ask the Match -> Leaderboard -> Predictions -> Fan Room);
            stacks below BallFeed on mobile with unique #predictions and #fan-room anchors. */}
        <aside
          aria-label="Match sidebar"
          className="flex flex-col gap-4 lg:col-span-4"
        >
          <div className="hidden lg:block">
            <AskMatchPanel matchId="demo" token={token ?? ''} />
          </div>
          <Leaderboard
            leaderboard={leaderboard}
            isLoading={isLeaderboardLoading}
            error={leaderboardError}
            currentUserId={user?.id ?? null}
          />
          <section id="predictions" className="scroll-mt-16">
            <PredictionPanel
              matchId="demo"
              currentInnings={match?.currentInnings ?? 1}
              balls={balls}
              token={token ?? ''}
              onRequireAuth={openAuthModal}
            />
          </section>
          <section id="fan-room" className="scroll-mt-16">
            <ChatPanel
              matchId="demo"
              messages={chatMessages}
              token={token ?? ''}
              onRequireAuth={openAuthModal}
            />
          </section>
        </aside>
      </main>

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <MatchPage />
    </AuthProvider>
  )
}

export default App
