import { withDatabaseAccess } from '../database.js'

export function createUserRepository(access = withDatabaseAccess) {
  return {
    async getCurrentUser() {
      return access(async database => {
        const { values } = await database.query('SELECT id, email, credits, is_tester FROM users LIMIT 1;')
        return values?.[0] ?? null
      })
    },
    async saveCurrentUser({ id, email, credits, is_tester = 0 }) {
      return access(database => database.run(
        'INSERT OR REPLACE INTO users (id, email, credits, is_tester) VALUES (?, ?, ?, ?);',
        [id, email, credits, is_tester], false
      ))
    },
    async deleteCurrentUser() {
      return access(database => database.run('DELETE FROM users;', [], false))
    },
    async updateCurrentUserCredits(userId, credits) {
      return access(database => database.run(
        'UPDATE users SET credits = ? WHERE id = ?;', [credits, userId], false
      ))
    },
    async updateCurrentUserFromSession({ id, credits, is_tester = null }) {
      return access(database => database.run(
        'UPDATE users SET credits = ?, is_tester = COALESCE(?, is_tester) WHERE id = ?;', [credits, is_tester, id], false
      ))
    },
  }
}

export const {
  getCurrentUser, saveCurrentUser, deleteCurrentUser, updateCurrentUserCredits, updateCurrentUserFromSession,
} = createUserRepository()
