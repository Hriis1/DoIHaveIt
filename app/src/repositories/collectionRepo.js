import { withDatabaseAccess } from '../database.js'

export async function getCollections() {
  return withDatabaseAccess(async database => {
    const { values } = await database.query(
      'SELECT id, name, created_at, updated_at FROM collections ORDER BY id ASC;'
    )

    return values ?? []
  })
}

export async function addCollection(name) {
  const collectionName = name.trim()
  if (!collectionName) throw new Error('Enter a collection name.')

  return withDatabaseAccess(database => database.run('INSERT INTO collections (name) VALUES (?);', [collectionName]))
}

export async function deleteCollection(id) {
  return withDatabaseAccess(async database => {
    await database.beginTransaction()
    try {
      // Only return photos that no other collection still uses.
      const { values } = await database.query(`
        SELECT DISTINCT image FROM items
        WHERE collection_id = ? AND image IS NOT NULL AND image NOT IN (
          SELECT image FROM items WHERE collection_id <> ? AND image IS NOT NULL
        );
      `, [id, id])
      await database.run('DELETE FROM items WHERE collection_id = ?;', [id], false)
      await database.run('DELETE FROM collections WHERE id = ?;', [id], false)
      await database.commitTransaction()
      return (values ?? []).map(item => item.image)
    } catch (error) {
      await database.rollbackTransaction()
      throw error
    }
  })
}
