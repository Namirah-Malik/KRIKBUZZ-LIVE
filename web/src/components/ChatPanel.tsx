import { useState, type FormEvent } from 'react'
import type { ChatMessageRecord } from '../hooks/useMatchSocket'

interface ChatPanelProps {
  matchId: string
  messages: ChatMessageRecord[]
  token: string
  onRequireAuth?: () => void
}

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

export function ChatPanel({
  matchId,
  messages,
  token,
  onRequireAuth,
}: ChatPanelProps) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || isSending) return

    setError(null)
    setIsSending(true)
    try {
      const res = await fetch(
        `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
          },
          body: JSON.stringify({ text }),
        }
      )

      if (res.status === 422) {
        setError('Message blocked')
        return
      }
      if (res.status === 429) {
        setError("You're sending messages too fast.")
        return
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? `Error (${res.status})`)
        return
      }

      // Do not optimistically append; message arrives via live WebSocket broadcast.
      setText('')
    } catch {
      setError('Failed to send message')
    } finally {
      setIsSending(false)
    }
  }

  return (
    <section className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="mb-2 text-base font-semibold text-slate-900">Live Chat</h2>

      <div className="mb-3 h-40 overflow-y-auto rounded border p-2 text-sm">
        {messages.length === 0 ? (
          <p className="text-gray-500">No chat messages yet</p>
        ) : (
          <ul className="space-y-1">
            {messages.map((msg) => (
              <li key={msg.id} className="animate-fade-slide-in">
                <span className="font-semibold">{msg.userName}: </span>
                <span>{msg.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!token.trim() ? (
        <div className="space-y-2">
          <p className="rounded-lg bg-slate-100 p-2.5 text-xs font-medium text-slate-700">
            Log in to chat
          </p>
          <input
            type="text"
            readOnly
            value=""
            onClick={() => onRequireAuth?.()}
            onFocus={() => onRequireAuth?.()}
            placeholder="Sign in to join the Fan Room..."
            aria-label="Sign in to chat"
            className="w-full cursor-pointer rounded border border-slate-300 bg-slate-50 px-2 py-1.5 text-sm text-slate-600 transition-colors duration-150 hover:border-emerald-500"
          />
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Say something..."
            className="flex-1 rounded border px-2 py-1 text-sm"
          />
          <button
            type="submit"
            disabled={isSending}
            className="rounded bg-blue-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          >
            Send
          </button>
        </form>
      )}

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  )
}
