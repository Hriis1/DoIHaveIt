import { AuthError } from '../auth/errors.js'

export const testerAccountLimit = 20
const testerCredits = 600

function prepareRegistrationBonus(database, email, upToUserId) {
  return database.prepare(`
    UPDATE users SET credits = credits + ?
    WHERE email = ? AND id <= ?;
  `).bind(300, email, upToUserId)
}

export function createAuthRepository(database) {
  return {
    getUserByEmail: email => database.prepare(`
      SELECT id, email, password_hash, credits, is_tester FROM users WHERE email = ?;
    `).bind(email).first(),

    registerUser: async ({ email, passwordHash, tokenHash, expiresAt }) => {
      try {
        // Create the account, grant any bonus, and create the first session in one transaction.
        const uptoUserId = 120 // Only grant the bonus to the first 120 users.
        const results = await database.batch([
          database.prepare(`
            INSERT INTO users (email, password_hash) VALUES (?, ?);
          `).bind(email, passwordHash),
          prepareRegistrationBonus(database, email, uptoUserId),
          database.prepare(`
            INSERT INTO sessions (user_id, token_hash, expires_at)
            SELECT id, ?, ? FROM users WHERE email = ?;
          `).bind(tokenHash, expiresAt, email),
          database.prepare(`
            SELECT id, email, credits, is_tester FROM users WHERE email = ?;
          `).bind(email),
        ])
        return results.at(-1).results[0]
      } catch (error) {
        if (/UNIQUE constraint failed: users.email/i.test(`${error.message} ${error.cause?.message ?? ''}`)) {
          throw new AuthError('An account with this email already exists.', 409)
        }
        throw error
      }
    },

    registerTester: async ({ passwordHash, tokenHash, expiresAt }) => {
      // Keep slot claims after account deletion and roll everything back if creation fails.
      const results = await database.batch([
        database.prepare(`
          INSERT INTO tester_registrations (slot, claim)
          SELECT COALESCE(MAX(slot), 0) + 1, ? FROM tester_registrations
          HAVING COALESCE(MAX(slot), 0) < ?;
        `).bind(tokenHash, testerAccountLimit),
        database.prepare(`
          INSERT INTO users (email, password_hash, credits, is_tester)
          SELECT 'doIHaveItTest' || slot || '@test.com', ?, ?, 1 FROM tester_registrations WHERE claim = ?;
        `).bind(passwordHash, testerCredits, tokenHash),
        database.prepare(`
          INSERT INTO sessions (user_id, token_hash, expires_at)
          SELECT users.id, ?, ? FROM tester_registrations
          JOIN users ON users.email = 'doIHaveItTest' || tester_registrations.slot || '@test.com'
          WHERE tester_registrations.claim = ?;
        `).bind(tokenHash, expiresAt, tokenHash),
        database.prepare(`
          SELECT users.id, users.email, users.credits, users.is_tester FROM sessions
          JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ?;
        `).bind(tokenHash),
      ])
      return results.at(-1).results[0]
    },

    async resetTesters() {
      // Remove tester data and release every slot in one transaction.
      await database.batch([
        database.prepare('DELETE FROM purchases WHERE user_id IN (SELECT id FROM users WHERE is_tester = 1);'),
        database.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_tester = 1);'),
        database.prepare('DELETE FROM users WHERE is_tester = 1;'),
        database.prepare('DELETE FROM tester_registrations;'),
      ])
    },

    createSession: (userId, tokenHash, expiresAt) => database.prepare(`
      INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?);
    `).bind(userId, tokenHash, expiresAt).run(),

    getSessionUser: (tokenHash, now) => database.prepare(`
      SELECT users.id, users.email, users.credits, users.is_tester
      FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?;
    `).bind(tokenHash, now).first(),

    deleteSession: tokenHash => database.prepare(`
      DELETE FROM sessions WHERE token_hash = ?;
    `).bind(tokenHash).run(),

    async deleteUser(userId) {
      // Remove the wallet and all dependent records together, including on other devices.
      await database.batch([
        database.prepare('DELETE FROM purchases WHERE user_id = ?;').bind(userId),
        database.prepare('DELETE FROM sessions WHERE user_id = ?;').bind(userId),
        database.prepare('DELETE FROM users WHERE id = ?;').bind(userId),
      ])
    },
  }
}
