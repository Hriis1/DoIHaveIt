import assert from 'node:assert/strict'
import { test } from 'node:test'
import worker from '../src/index.js'
import { authFixture } from './auth-fixture.js'
import { createAuthRepository, testerAccountLimit } from '../src/repositories/authRepo.js'

const secret = 'fixture-secret'

function setup(t) {
  const { database, env, request } = authFixture(t)
  env.TESTER_SECRET = secret
  const register = (key = secret, method = 'POST') => worker.fetch(new Request('https://example.com/auth/register/tester', {
    method, headers: { 'X-Tester-Secret': key },
  }), env)
  const issued = () => database.prepare('SELECT COUNT(*) AS count FROM tester_registrations').get().count
  return { database, env, request, register, issued }
}

test('tester registration checks the secret and returns a usable session and password', async t => {
  const { database, register, request, issued } = setup(t)
  assert.equal((await register('incorrect')).status, 401)
  assert.equal((await register(secret, 'GET')).status, 405)
  const preflight = await register('', 'OPTIONS')
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'X-Tester-Secret')
  assert.equal(issued(), 0)
  assert.equal((await request('register', { body: { email: 'doihaveittest1@test.com', password: 'unrelated' } })).status, 400)
  assert.equal((await request('register', { body: { email: 'doihaveittest50@test.com', password: 'unrelated' } })).status, 400)

  const response = await register()
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  const { user, token, password } = await response.json()
  assert.deepEqual(user, { id: 1, email: 'doIHaveItTest1@test.com', credits: 600 })
  assert.match(password, /^[A-Za-z0-9_-]{8}$/)
  assert.equal(database.prepare('SELECT is_tester FROM users WHERE id = ?').get(user.id).is_tester, 1)
  assert.notEqual(database.prepare('SELECT password_hash FROM users').get().password_hash, password)
  assert.deepEqual(await (await request('me', { token })).json(), { user })
  const login = await request('login', { body: { email: user.email.toLowerCase(), password } })
  assert.equal(login.status, 200)
  assert.deepEqual((await login.json()).user, user)
})

test('tester registration rolls back failed slots and enforces the configured limit across simultaneous calls and deletions', async t => {
  const { database, env, register, issued } = setup(t)
  database.exec("CREATE TRIGGER reject_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'fail'); END;")
  assert.equal((await register()).status, 503)
  assert.equal(issued(), 0)
  database.exec('DROP TRIGGER reject_session; CREATE TABLE purchases (user_id INTEGER);')

  const responses = await Promise.all(Array.from({ length: testerAccountLimit + 2 }, () => register()))
  const users = await Promise.all(responses.filter(response => response.status === 201).map(async response => (await response.json()).user))
  assert.deepEqual(users.map(user => user.email), Array.from({ length: testerAccountLimit }, (_, index) => `doIHaveItTest${index + 1}@test.com`))
  const refused = responses.filter(response => response.status === 409)
  assert.equal(refused.length, 2)
  assert.deepEqual(await refused[0].json(), { error: 'No tester accounts are available.' })
  await createAuthRepository(env.DB).deleteUser(users[0].id)
  assert.equal((await register()).status, 409)
  assert.equal(issued(), testerAccountLimit)
})

test('the D1 table permits higher slot numbers when the configured limit changes', t => {
  const { database } = authFixture(t)
  database.prepare('INSERT INTO tester_registrations VALUES (?, ?)').run(20, 'existing-claim')
  database.prepare('INSERT INTO tester_registrations VALUES (?, ?)').run(50, 'later-claim')
  assert.deepEqual(database.prepare('SELECT slot, claim FROM tester_registrations ORDER BY slot').all().map(row => [row.slot, row.claim]),
    [[20, 'existing-claim'], [50, 'later-claim']])
})
