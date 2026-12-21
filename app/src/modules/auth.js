import { Capacitor } from '@capacitor/core'
import { AuthRequestError, requestAuth } from './authApi.js'
import { getSessionToken, saveSessionToken, deleteSessionToken } from './sessionStorage.js'
import { testerCredentialsStorage } from './testerCredentialsStorage.js'
import {
  getCurrentUser, saveCurrentUser, deleteCurrentUser, updateCurrentUserCredits, updateCurrentUserFromSession,
} from '../repositories/userRepo.js'
import { prepareCreditPacksForDeletion, logOutCreditPacks } from './creditPacks.js'

export function createAuth({ api = requestAuth, tokens = { getSessionToken, saveSessionToken, deleteSessionToken },
  users = { getCurrentUser, saveCurrentUser, deleteCurrentUser, updateCurrentUserCredits, updateCurrentUserFromSession },
  testerCredentials = testerCredentialsStorage,
  preparePurchases = prepareCreditPacksForDeletion, logoutPurchases = logOutCreditPacks, isNative = Capacitor.isNativePlatform() } = {}) {
  let memoryUser = null
  let deleting = false
  let deletedUser
  let loggingOut = false
  let loggedOut = false
  let sessionVersion = 0
  const creditListeners = new Set()
  const getUser = () => deletedUser || loggedOut ? Promise.resolve(null) : isNative ? users.getCurrentUser() : Promise.resolve(memoryUser)
  const saveUser = async user => {
    if (isNative) await users.saveCurrentUser(user)
    else memoryUser = user
  }

  async function requestSignIn(action, credentials, signal) {
    if (loggingOut) throw new Error('Logout is in progress.')
    if (deleting || deletedUser) throw new Error('Finish account-deletion cleanup before signing in.')
    signal?.throwIfAborted()
    const result = await api(action, { credentials, signal })
    signal?.throwIfAborted()
    return result
  }

  async function saveSession(result, signal) {
    signal?.throwIfAborted()
    await tokens.saveSessionToken(result.token)
    try { await saveUser(result.user) } catch {
      await tokens.deleteSessionToken()
      throw new Error('Could not save your account on this device. Please try again.')
    }
    loggedOut = false
    sessionVersion++
  }

  return {
    getCurrentUser: getUser,
    async refreshCredits({ signal } = {}) {
      const version = sessionVersion
      if (loggingOut || loggedOut) throw new Error('Please log in again to refresh your balance.')
      if (deleting || deletedUser) throw new Error('Account deletion is in progress.')
      const user = await getUser()
      const token = await tokens.getSessionToken()
      signal?.throwIfAborted()
      if (!user || !token) throw new Error('Please log in again to refresh your balance.')
      const result = await api('me', { token, signal })
      signal?.throwIfAborted()
      const current = await getUser()
      if (deleting || deletedUser || current?.id !== user.id || result.user.id !== user.id || await tokens.getSessionToken() !== token) return
      if (deleting || deletedUser || version !== sessionVersion) return
      signal?.throwIfAborted()
      const updated = { ...current, credits: result.user.credits }
      if (result.user.is_tester !== undefined) updated.is_tester = result.user.is_tester
      if (isNative) await users.updateCurrentUserFromSession(result.user)
      else memoryUser = updated
      if (deleting || deletedUser || version !== sessionVersion) return
      for (const listener of creditListeners) listener(updated)
      return updated
    },
    subscribeCreditBalance(listener) {
      creditListeners.add(listener)
      return () => creditListeners.delete(listener)
    },
    async updateCredits(userId, credits) {
      const version = sessionVersion
      if (deleting || deletedUser || loggingOut || loggedOut) return
      if (!Number.isSafeInteger(credits) || credits < 0) throw new Error('Invalid credit balance.')
      const user = await getUser()
      if (deleting || deletedUser || version !== sessionVersion || !user || user.id !== userId) return
      const updated = { ...user, credits }
      if (isNative) await users.updateCurrentUserCredits(userId, credits)
      else memoryUser = updated
      if (deleting || deletedUser || version !== sessionVersion) return
      for (const listener of creditListeners) listener(updated)
    },
    async signIn(action, credentials, { signal } = {}) {
      const result = await requestSignIn(action, credentials, signal)
      await saveSession(result, signal)
      return result.user
    },
    async signInAsTester({ signal } = {}) {
      const saved = await testerCredentials.get()
      signal?.throwIfAborted()
      if (saved) {
        let result
        try {
          result = await requestSignIn('login', { email: saved.emailTester, password: saved.passwordTester }, signal)
        } catch (error) {
          // A connection or server failure must leave the saved account available for another try.
          signal?.throwIfAborted()
          if (!(error instanceof AuthRequestError) || error.status !== 401 || error.message !== 'Email or password is incorrect.') throw error
          await testerCredentials.clear()
        }
        if (result) {
          await saveSession(result, signal)
          return { user: result.user }
        }
      }

      const result = await requestSignIn('register/tester', undefined, signal)
      let credentialsSaved = true
      try { await testerCredentials.save(result.user.email, result.password) } catch { credentialsSaved = false }
      await saveSession(result, signal)
      return { user: result.user, password: result.password, credentialsSaved }
    },
    async logOut() {
      if (loggingOut || deleting || deletedUser) throw new Error('An account operation is already in progress.')
      loggingOut = true
      sessionVersion++
      try {
        await logoutPurchases()
        loggedOut = true
        // Server revocation is best effort; local logout must work offline too.
        try {
          const token = await tokens.getSessionToken()
          if (token) await api('logout', { token })
        } catch {}
        const results = await Promise.allSettled([
          tokens.deleteSessionToken(),
          isNative ? users.deleteCurrentUser() : Promise.resolve().then(() => { memoryUser = null }),
        ])
        for (const listener of creditListeners) listener(null)
        if (results.some(result => result.status === 'rejected')) {
          throw new Error('Could not clear your saved login. Please try logging out again.')
        }
      } finally {
        loggingOut = false
      }
    },
    async deleteAccount(password) {
      if (loggingOut || loggedOut) throw new Error('Please log in again to delete your account.')
      if (deleting) throw new Error('Account deletion is already in progress.')
      if (typeof password !== 'string' || !password) throw new Error('Enter your password.')
      deleting = true
      let finishPurchases
      let remotelyDeleted = Boolean(deletedUser)
      try {
        const user = deletedUser ?? await getUser()
        if (!user) throw new Error('Please log in again to delete your account.')
        if (!deletedUser) {
          const token = await tokens.getSessionToken()
          if (!token) throw new Error('Please log in again to delete your account.')
          finishPurchases = await preparePurchases(user.id)
          await api('delete', { token, credentials: { password } })
          remotelyDeleted = true
          deletedUser = user
          for (const listener of creditListeners) listener(null)
        }
        // Try both local removals even if one fails; a retry only repeats local cleanup.
        const results = await Promise.allSettled([
          tokens.deleteSessionToken(),
          isNative ? users.deleteCurrentUser() : Promise.resolve().then(() => { memoryUser = null }),
        ])
        if (results.some(result => result.status === 'rejected')) {
          throw new Error('Your account was deleted, but phone cleanup failed. Tap Delete account again to retry cleanup.')
        }
        deletedUser = undefined
      } finally {
        finishPurchases?.(remotelyDeleted)
        deleting = false
      }
    },
    async restoreSession() {
      const token = await tokens.getSessionToken()
      if (!token) return { state: 'login' }
      try {
        const { user } = await api('me', { token })
        await saveUser(user)
        return { state: 'authenticated', user }
      } catch (error) {
        if (error.status === 401) {
          await tokens.deleteSessionToken()
          if (isNative) await users.deleteCurrentUser()
          else memoryUser = null
          return { state: 'login', message: 'Your session has expired. Please log in again.' }
        }
        // Keep cached wallet data and the token when the server cannot be reached
        const user = await getUser()
        if (user) return { state: 'offline', user }
        throw error
      }
    },
  }
}

export const auth = createAuth()
