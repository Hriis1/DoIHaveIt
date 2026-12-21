import { Capacitor } from '@capacitor/core'
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage'

export function createTesterCredentialsStorage(capacitor = Capacitor, storage = SecureStorage) {
  const key = 'doihaveit.auth.tester-credentials'
  let memory = null

  async function nativeOperation(operation) {
    try { return await operation() } catch {
      throw new Error('Could not access saved tester credentials. Please try again.')
    }
  }

  return {
    async get() {
      const saved = capacitor.isNativePlatform()
        ? await nativeOperation(() => storage.get(key, false, false)) : memory
      if (saved !== null && (typeof saved?.emailTester !== 'string' || !saved.emailTester.trim()
          || typeof saved.passwordTester !== 'string' || !/^[A-Za-z0-9_-]{8}$/.test(saved.passwordTester))) {
        throw new Error('The saved tester credentials are invalid.')
      }
      return saved
    },
    async save(emailTester, passwordTester) {
      // Store the pair together, with sync and device migration disabled.
      const saved = { emailTester, passwordTester }
      if (!capacitor.isNativePlatform()) { memory = saved; return }
      await nativeOperation(() => storage.set(key, saved, false, false, KeychainAccess.whenUnlockedThisDeviceOnly))
    },
    async clear() {
      if (!capacitor.isNativePlatform()) { memory = null; return }
      await nativeOperation(() => storage.remove(key, false))
    },
  }
}

export const testerCredentialsStorage = createTesterCredentialsStorage()
