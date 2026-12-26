import { useEffect, useRef, useState } from 'react'

export type ExtrasType = 'NONE' | 'WIDE' | 'NOBALL' | 'BYE' | 'LEGBYE'

export interface BallRecord {
  seq: number
  innings: number
  overNumber: number
  ballInOver: number
  batsman: string
  bowler: string
  runsBatter: number
  extrasType: ExtrasType
  extrasRuns: number
  isLegal: boolean
  isWicket: boolean
  wicketType: string | null
  commentary: string | null
}

export interface ChatMessageRecord {
  id: string
  matchId: string
  userId: string
  userName: string
  text: string
  createdAt: string
}

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface UseMatchSocketResult {
  balls: BallRecord[]
  chatMessages: ChatMessageRecord[]
  connectionStatus: ConnectionStatus
  lastError: string | null
}

const INITIAL_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 15000

function getWsBaseUrl(): string {
  const explicitWs = import.meta.env.VITE_WS_URL as string | undefined
  if (explicitWs) {
    return explicitWs.replace(/\/+$/, '')
  }

  const apiUrl = import.meta.env.VITE_API_URL as string | undefined
  if (apiUrl) {
    return apiUrl.replace(/^http/, 'ws').replace(/\/+$/, '')
  }

  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${window.location.hostname}:4000`
  }

  return 'ws://localhost:4000'
}

function isClientRejectionClose(code: number): boolean {
  // 1000 = normal close, 1001 = going away, 1006 = abnormal/network drop,
  // 1012 = service restart, 1013 = try again later. Other non-1000 codes
  // (e.g. 4000/4001/1008) indicate a client/request rejection that won't
  // succeed on retry.
  return (
    code !== 1000 &&
    code !== 1001 &&
    code !== 1006 &&
    code !== 1012 &&
    code !== 1013
  )
}

export function useMatchSocket(matchId: string): UseMatchSocketResult {
  const [balls, setBalls] = useState<BallRecord[]>([])
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([])
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('connecting')
  const [lastError, setLastError] = useState<string | null>(null)

  const highestSeqRef = useRef(0)
  const backoffMsRef = useRef(INITIAL_BACKOFF_MS)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const unmountedRef = useRef(false)

  useEffect(() => {
    unmountedRef.current = false
    highestSeqRef.current = 0
    backoffMsRef.current = INITIAL_BACKOFF_MS
    setBalls([])
    setChatMessages([])
    setConnectionStatus('connecting')
    setLastError(null)

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current)
        reconnectTimerRef.current = null
      }
    }

    const connect = (since: number) => {
      if (unmountedRef.current) return

      const baseUrl = getWsBaseUrl()
      const url = `${baseUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => {
        if (unmountedRef.current) {
          ws.close(1000, 'Component unmounted')
          return
        }
        backoffMsRef.current = INITIAL_BACKOFF_MS
        setConnectionStatus('open')
        setLastError(null)
      }

      ws.onmessage = (event: MessageEvent) => {
        if (unmountedRef.current) return
        try {
          const parsed = JSON.parse(String(event.data)) as {
            type?: string
          } & Partial<BallRecord & ChatMessageRecord>

          if (parsed.type === 'chat' && typeof parsed.id === 'string') {
            const chatMsg: ChatMessageRecord = {
              id: parsed.id,
              matchId: String(parsed.matchId ?? matchId),
              userId: String(parsed.userId ?? ''),
              userName: String(parsed.userName ?? ''),
              text: String(parsed.text ?? ''),
              createdAt: String(parsed.createdAt ?? ''),
            }
            setChatMessages((prev) => [...prev, chatMsg])
            return
          }

          if (
            parsed.type === 'commentary' &&
            typeof parsed.seq === 'number' &&
            typeof parsed.commentary === 'string'
          ) {
            const targetSeq = parsed.seq
            const commentaryText = parsed.commentary
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === targetSeq ? { ...b, commentary: commentaryText } : b
              )
            )
            return
          }

          if (parsed.type !== 'ball' || typeof parsed.seq !== 'number') {
            return
          }

          const ball = parsed as BallRecord
          if (ball.seq > highestSeqRef.current) {
            highestSeqRef.current = ball.seq
          }

          setBalls((prev) => {
            if (prev.some((existing) => existing.seq === ball.seq)) {
              console.warn(`Duplicate ball seq received and ignored: ${ball.seq}`)
              return prev
            }
            const next = [...prev, ball]
            next.sort((a, b) => a.seq - b.seq)
            return next
          })
        } catch (err) {
          console.error('Failed to parse WebSocket message:', err)
        }
      }

      ws.onerror = () => {
        if (unmountedRef.current) return
        setLastError('WebSocket connection error')
      }

      ws.onclose = (event: CloseEvent) => {
        if (unmountedRef.current) return

        if (isClientRejectionClose(event.code)) {
          clearReconnectTimer()
          setConnectionStatus('closed')
          setLastError(event.reason || `Connection closed (${event.code})`)
          return
        }

        setConnectionStatus('reconnecting')
        const delay = backoffMsRef.current
        backoffMsRef.current = Math.min(delay * 2, MAX_BACKOFF_MS)

        clearReconnectTimer()
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null
          connect(highestSeqRef.current)
        }, delay)
      }
    }

    connect(0)

    return () => {
      unmountedRef.current = true
      clearReconnectTimer()
      if (wsRef.current) {
        wsRef.current.close(1000, 'Component unmounted')
        wsRef.current = null
      }
    }
  }, [matchId])

  return { balls, chatMessages, connectionStatus, lastError }
}
