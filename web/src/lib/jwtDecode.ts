/**
 * Decodes the `userId` claim from a JWT payload client-side for UI highlighting
 * (e.g. highlighting the current user's row on the leaderboard).
 * Does NOT verify the signature — authorization is enforced server-side.
 */
export function decodeUserIdFromToken(token: string): string | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  const parts = trimmed.split('.')
  if (parts.length !== 3) return null

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const json = atob(padded)
    const payload = JSON.parse(json) as { userId?: unknown }
    return typeof payload.userId === 'string' ? payload.userId : null
  } catch {
    return null
  }
}
