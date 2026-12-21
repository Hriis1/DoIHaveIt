import { AuthError } from './errors.js'
import { createSessionToken, hashSessionToken } from './credentials.js'

const sessionDuration = 30 * 24 * 60 * 60 * 1000

export const sqlDate = date => date.toISOString().slice(0, 19).replace('T', ' ')

export function createSessionCredentials() {
  const token = createSessionToken()
  return { token, tokenHash: hashSessionToken(token), expiresAt: sqlDate(new Date(Date.now() + sessionDuration)) }
}

export function readSessionToken(request) {
  const match = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)
  if (!match) throw new AuthError('A valid session token is required.', 401)
  return match[1]
}
