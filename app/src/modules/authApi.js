const baseUrl = 'https://doihaveit-api.hrishd.workers.dev/auth'
const buildTesterSecret = import.meta.env?.VITE_TESTER_SECRET?.trim()

export const testerRegistrationEnabled = Boolean(buildTesterSecret)

export class AuthRequestError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.status = status
  }
}

export function createAuthApi(request = fetch, testerSecret = buildTesterSecret) {
  return async function requestAuth(action, { credentials, token, signal } = {}) {
    signal?.throwIfAborted()
    const registeringTester = action === 'register/tester'
    if (registeringTester && !testerSecret) throw new AuthRequestError('Tester registration is unavailable.')
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    signal?.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(() => controller.abort(), 30000)
    try {
      const response = await request(`${baseUrl}/${action}`, {
        method: action === 'me' ? 'GET' : 'POST',
        headers: { ...(credentials ? { 'Content-Type': 'application/json' } : {}),
          ...(registeringTester ? { 'X-Tester-Secret': testerSecret } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(credentials ? { body: JSON.stringify(action === 'delete' ? { password: credentials.password }
          : { email: credentials.email, password: credentials.password }) } : {}),
        signal: controller.signal,
      })
      let result
      try { result = await response.json() } catch {
        throw new AuthRequestError('Could not read the server response. Please try again.', response.status)
      }
      if (!response.ok) throw new AuthRequestError(
        typeof result?.error === 'string' && result.error.trim() ? result.error : 'Authentication failed. Please try again.', response.status
      )
      signal?.throwIfAborted()
      if (action === 'delete' || action === 'logout') {
        if (result?.success !== true) throw new AuthRequestError(action === 'delete'
          ? 'The server did not confirm account deletion. Please try again.' : 'The server did not confirm logout.')
        return { success: true }
      }
      const user = result?.user
      if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || typeof user.email !== 'string' || !user.email.trim()
          || !Number.isSafeInteger(user.credits) || user.credits < 0
          || (Object.hasOwn(user, 'is_tester') && user.is_tester !== 0 && user.is_tester !== 1)
          || (action !== 'me' && (typeof result.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token)))
          || (registeringTester && (typeof result.password !== 'string' || !/^[A-Za-z0-9_-]{8}$/.test(result.password)))) {
        throw new AuthRequestError('The server returned invalid account data. Please try again.')
      }
      signal?.throwIfAborted()
      return {
        user: {
          id: user.id, email: user.email, credits: user.credits,
          ...(Object.hasOwn(user, 'is_tester') ? { is_tester: user.is_tester } : {}),
        },
        ...(action !== 'me' ? { token: result.token } : {}),
        ...(registeringTester ? { password: result.password } : {}),
      }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof AuthRequestError) throw error
      throw new AuthRequestError(controller.signal.aborted
        ? 'The request timed out. Please try again.' : 'Could not connect. Check your connection and try again.')
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
  }
}

export const requestAuth = createAuthApi()
