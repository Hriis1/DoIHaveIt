import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { respond } from '../http.js'
import { AuthError } from '../auth/errors.js'
import { hashPassword } from '../auth/credentials.js'
import { createSessionCredentials } from '../auth/session.js'
import { createAuthRepository } from '../repositories/authRepo.js'

const jsonResponse = (body, status, headers = {}) => respond(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
})

export async function handleTesterRegistration(request, env) {
  if (request.method === 'OPTIONS') {
    return respond(null, { status: 204, headers: {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Tester-Secret',
      'Cache-Control': 'no-store',
    } })
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'POST, OPTIONS' })

  try {
    if (!env.DB) throw new AuthError('Authentication database is not configured.', 503)
    if (!env.AUTH_RATE_LIMITER) throw new AuthError('Authentication rate limiter is not configured.', 503)
    const { success } = await env.AUTH_RATE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' })
    if (!success) return jsonResponse({ error: 'Too many attempts. Please try again later.' }, 429, { 'Retry-After': '60' })

    const secret = env.TESTER_SECRET?.trim()
    if (!secret) throw new AuthError('Tester registration is unavailable.', 503)
    const expected = Buffer.from(secret)
    const supplied = Buffer.from(request.headers.get('X-Tester-Secret') ?? '')
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new AuthError('Tester registration is unauthorized.', 401)
    }

    const password = randomBytes(6).toString('base64url')
    const { token, tokenHash, expiresAt } = createSessionCredentials()
    const user = await createAuthRepository(env.DB).registerTester({ passwordHash: hashPassword(password), tokenHash, expiresAt })
    if (!user) throw new AuthError('No tester accounts are available.', 409)
    return jsonResponse({ user, token, password }, 201)
  } catch (error) {
    if (error instanceof AuthError) return jsonResponse({ error: error.message }, error.status)
    return jsonResponse({ error: 'Authentication could not be completed. Please try again.' }, 503)
  }
}
