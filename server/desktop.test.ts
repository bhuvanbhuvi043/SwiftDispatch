import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../server.ts'

// All runs use empty fixtures, an injected desktop launcher and ephemeral loopback ports.
// Never open the Windows executable or load a real workspace or connection.
function temporaryDirectory() {
  const dir = mkdtempSync(join(tmpdir(), 'swift-desktop-test-'))
  return {
    dir,
    clear() {
      for (const f of readdirSync(dir)) {
        if (/^swift\.sqlite(?:-wal|-shm|-journal)?$/.test(f)) unlinkSync(join(dir, f))
      }
      rmdirSync(dir)
    },
  }
}

async function fixture(t: TestContext, open: () => Promise<void>) {
  const temp = temporaryDirectory()
  const instance = await createApp(temp.dir, false, {}, open)
  const server = instance.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await instance.close()
    temp.clear()
  })
  const origin = 'http://127.0.0.1:' + address.port
  const headers = { Origin: origin, 'X-SwiftDispatch': 'workspace' }
  const post = async (expected: number, overrides: RequestInit = {}, suffix = '') => {
    const res = await fetch(origin + '/api/desktop/open' + suffix, { method: 'POST', headers, ...overrides })
    const data = await res.json() as { error?: string; ok?: boolean }
    assert.equal(res.status, expected, JSON.stringify(data))
    assert.match(res.headers.get('cache-control') || '', /no-store/)
    return data
  }
  return { origin, headers, post }
}

test('opening the desktop before login requires the exact workspace origin, header and an empty POST', async t => {
  let calls = 0
  const { origin, post, headers } = await fixture(t, async () => { calls++ })
  await post(403, { headers: { Origin: origin } })
  await post(403, { headers: { 'X-SwiftDispatch': 'workspace' } })
  await post(403, { headers: { ...headers, Origin: 'null' } })
  await post(403, { headers: { ...headers, Origin: origin.replace('127.0.0.1', 'localhost') } })
  await post(403, { headers: { ...headers, Origin: origin.replace('http:', 'https:') } })
  await post(400, { body: JSON.stringify({ target: 'ignored' }) })
  await post(400, {}, '?target=ignored')
  await post(401, { method: 'GET' })
  assert.equal(calls, 0)
  assert.deepEqual(await post(200), { ok: true })
  await post(429)
  assert.equal(calls, 1)
})

test('a failed desktop spawn returns a controlled error and throttles repeated clicks', async t => {
  let calls = 0
  const { post } = await fixture(t, async () => { calls++; throw new Error('local filesystem details') })
  const response = await post(503)
  assert.doesNotMatch(response.error || '', /local filesystem details/)
  await post(429)
  assert.equal(calls, 1)
})

test('a desktop child announces the actual port, reuses only its workspace and exits on stdin EOF',
  { timeout: 20000 }, async t => {
    const temp = temporaryDirectory()
    const other = temporaryDirectory()
    const children: ReturnType<typeof spawn>[] = []
    t.after(async () => {
      for (const child of children) {
        if (child.exitCode !== null || child.signalCode !== null) continue
        const closed = once(child, 'close')
        child.stdin?.end()
        const deadline = setTimeout(() => child.kill(), 2000)
        await closed
        clearTimeout(deadline)
      }
      temp.clear()
      other.clear()
    })
    const source = new URL('../server.ts', import.meta.url).href
    const script = 'import { startWorkspace } from ' + JSON.stringify(source) +
      '; await startWorkspace(process.argv[1], false, Number(process.argv[2]), {})'
    function run(directory: string, port: number) {
      const child = spawn(process.execPath, ['--input-type=module', '--eval', script, '--', directory, String(port), '--desktop-child'], {
        windowsHide: true, stdio: 'pipe',
      })
      children.push(child)
      const exited = once(child, 'close')
      const lines = createInterface({ input: child.stdout })
      const seen: string[] = []
      lines.on('line', line => seen.push(line))
      let error = ''
      child.stderr.on('data', data => { error += data })
      return { child, lines, seen, exited, error: () => error }
    }
    // Reserve an OS-assigned port, then let the new child exercise the normal unused-port probe.
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const address = probe.address()
    assert.ok(address && typeof address === 'object')
    const port = address.port
    await new Promise<void>(resolve => probe.close(() => resolve()))
    const origin = 'http://127.0.0.1:' + port
    const expected = 'SwiftDispatch is ready at ' + origin
    const owner = run(temp.dir, port)
    const marker = await Promise.race([once(owner.lines, 'line').then(([line]) => line), owner.exited.then(() => '')])
    assert.equal(marker, expected, owner.error())
    const second = run(temp.dir, port)
    assert.equal((await second.exited)[0], 0, second.error())
    assert.deepEqual(second.seen, [expected])
    const mismatch = run(other.dir, port)
    assert.notEqual((await mismatch.exited)[0], 0)
    assert.deepEqual(mismatch.seen, [])
    assert.deepEqual(readdirSync(other.dir), [])
    const res = await fetch(origin + '/api/auth/session', { headers: { 'X-SwiftDispatch': 'workspace' } })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { user: null, setup: true })
    owner.child.stdin.end()
    assert.equal((await owner.exited)[0], 0, owner.error())
    assert.deepEqual(owner.seen, [expected])
    const reopened = new DatabaseSync(join(temp.dir, 'swift.sqlite'), { readOnly: true })
    try { assert.equal(reopened.prepare('SELECT count(*) n FROM queue_owner').get()?.n, 0) }
    finally { reopened.close() }
  })

