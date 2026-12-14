import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { fixture } from './catalog-fixture.js'

const source = readFileSync(new URL('../src/repositories/itemRepo.js', import.meta.url), 'utf8')
  .replace(/^import .*\r?\n/gm, '').replaceAll('export async function', 'async function')

test('removal is scoped to one collection item and preserves products, barcodes and other collections', async t => {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  database.exec(`
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE codes (code TEXT, product_id INTEGER REFERENCES products(id));
    CREATE TABLE items (id INTEGER PRIMARY KEY, collection_id INTEGER, product_id INTEGER REFERENCES products(id), image TEXT);
    INSERT INTO products VALUES (1, 'Product');
    INSERT INTO codes VALUES ('123', 1);
    INSERT INTO items VALUES (7, 3, 1, 'item-photos/first.jpg'), (8, 4, 1, 'item-photos/second.jpg');
  `)
  let failDelete = false
  const context = { withDatabaseAccess: operation => operation({
    query: async (sql, values) => ({ values: database.prepare(sql).all(...values) }),
    run: async (sql, values) => {
      if (failDelete) throw new Error('Write failed')
      return database.prepare(sql).run(...values)
    },
  }) }
  runInNewContext(source + '\nthis.remove = removeCollectionItem', context)
  assert.equal(await context.remove(4, 7), null)
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM items').get().n, 2)
  failDelete = true
  await assert.rejects(context.remove(3, 7), /Write failed/)
  assert.equal(database.prepare('SELECT image FROM items WHERE id = 7').get().image, 'item-photos/first.jpg')
  failDelete = false
  assert.equal(await context.remove(3, 7), 'item-photos/first.jpg')
  assert.equal(await context.remove(3, 7), null)
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM products').get().n, 1)
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM codes').get().n, 1)
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM items').get().n, 1)
  assert.equal(database.prepare('SELECT image FROM items WHERE id = 8').get().image, 'item-photos/second.jpg')
})

test('collection deletion is atomic and only returns photos that can be removed', async t => {
  const { database, adapter, snapshot } = fixture(t)
  const source = readFileSync(new URL('../src/repositories/collectionRepo.js', import.meta.url), 'utf8')
    .replace(/^import .*\r?\n/gm, '').replaceAll('export async function', 'async function')
  const context = { withDatabaseAccess: operation => operation(adapter) }
  runInNewContext(source + '\nthis.remove = deleteCollection', context)

  database.exec(`
    INSERT INTO catalogs (id, name) VALUES (1, 'Catalog');
    INSERT INTO products (id, brand, name, catalog_id) VALUES (1, 'Brand', 'Product', 1);
    INSERT INTO codes (code, product_id, catalog_id) VALUES ('123', 1, 1);
    INSERT INTO collections (id, name) VALUES (1, 'Remove'), (2, 'Keep'), (3, 'Empty');
    INSERT INTO items (collection_id, product_id, image) VALUES
      (1, 1, 'item-photos/first.jpg'), (1, 1, 'item-photos/shared.jpg'),
      (1, 1, NULL), (2, 1, 'item-photos/shared.jpg');
    CREATE TRIGGER reject_delete BEFORE DELETE ON collections
    BEGIN SELECT RAISE(ABORT, 'Delete failed'); END;
  `)
  const before = snapshot()
  await assert.rejects(context.remove(1), /Delete failed/)
  assert.equal(snapshot(), before)

  database.exec('DROP TRIGGER reject_delete;')
  assert.deepEqual(Array.from(await context.remove(1)), ['item-photos/first.jpg'])
  assert.deepEqual(Array.from(await context.remove(3)), [])
  assert.deepEqual(Array.from(await context.remove(1)), [])
  assert.equal(database.prepare('SELECT id FROM collections').get().id, 2)
  assert.equal(database.prepare('SELECT image FROM items').get().image, 'item-photos/shared.jpg')
  for (const table of ['products', 'codes', 'catalogs']) {
    assert.equal(database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 1)
  }
})
