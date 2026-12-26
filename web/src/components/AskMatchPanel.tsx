import { useState, type FormEvent } from 'react'

interface AskMatchPanelProps {
  matchId: string
  token: string
}

const SUGGESTED_QUESTIONS = [
  "What's the current score?",
  "Who's the top scorer?",
  'How many wickets have fallen?',
  'Who has the most wickets?',
] as const

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

export function AskMatchPanel({ matchId, token }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim()
    if (!trimmed || isLoading || !token.trim()) return

    setError(null)
    setIsLoading(true)

    try {
      const res = await fetch(
        `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token.trim()}`,
          },
          body: JSON.stringify({ question: trimmed }),
        }
      )

      const data = (await res.json().catch(() => ({}))) as {
        answer?: string
        error?: string
      }

      if (!res.ok) {
        setError(data.error ?? `Request failed (${res.status})`)
        return
      }

      setAnswer(data.answer ?? "I'm not able to answer that right now.")
    } catch {
      setError('Unable to reach match assistant')
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void submitQuestion(question)
  }

  const handleChipClick = (chipQuestion: string) => {
    setQuestion(chipQuestion)
    void submitQuestion(chipQuestion)
  }

  return (
    <section
      aria-label="Ask the Match"
      className="w-full rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900">Ask the Match</h2>
        <span className="text-xs font-medium text-emerald-700">
          Grounded AI Stats
        </span>
      </div>

      {!token.trim() ? (
        <p className="rounded-xl bg-slate-100 p-3 text-sm font-medium text-slate-700">
          Log in to ask
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isLoading}
                onClick={() => handleChipClick(q)}
                className="min-h-[34px] rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about scores, wickets, or players..."
              className="min-h-[40px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isLoading || !question.trim()}
              className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {isLoading ? 'Asking...' : 'Ask'}
            </button>
          </form>

          {isLoading && (
            <p role="status" className="text-xs font-medium text-slate-500">
              Checking match stats...
            </p>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          )}

          {answer !== null && !isLoading && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-relaxed text-slate-800">
              {answer}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
