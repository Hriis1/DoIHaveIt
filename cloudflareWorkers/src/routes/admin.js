import { timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { respond } from '../http.js'
import { createAuthRepository } from '../repositories/authRepo.js'

const jsonResponse = (body, status, headers = {}) => respond(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
})

export async function handleTesterReset(request, env) {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'POST' })

  const secret = env.ADMIN_KEY?.trim()
  if (!secret) return jsonResponse({ error: 'Tester reset is unavailable.' }, 503)
  const expected = Buffer.from(secret)
  const supplied = Buffer.from(request.headers.get('X-Admin-Key') ?? '')
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return jsonResponse({ error: 'Tester reset is unauthorized.' }, 401)
  }

  try {
    await createAuthRepository(env.DB).resetTesters()
    return jsonResponse({ success: true }, 200)
  } catch {
    return jsonResponse({ error: 'Tester reset could not be completed. Please try again.' }, 503)
  }
}
