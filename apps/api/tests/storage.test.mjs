import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Fastify from 'fastify'
import { createManagementFixture } from './helpers/management-fixture.mjs'

let f, s3, endpoint, config, pack
const objects = new Map(),
  requests = []
let failUploads = false
const failDeletes = new Set()
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWioAAAAASUVORK5CYII=',
  'base64',
)
const upload = (
  url = '/api/admin/media?collection=library',
  user = f.owner,
  body = png,
) =>
  f.app.inject({
    method: 'POST',
    url,
    headers: {
      authorization: `Bearer ${user.token}`,
      'content-type': 'multipart/form-data; boundary=storage-boundary',
    },
    payload: Buffer.concat([
      Buffer.from(
        '--storage-boundary\r\nContent-Disposition: form-data; name="file"; filename="image.png"\r\nContent-Type: image/png\r\n\r\n',
      ),
      body,
      Buffer.from('\r\n--storage-boundary--\r\n'),
    ]),
  })
async function configure(changes = {}) {
  config = { ...config, ...changes, s3: { ...config.s3, ...changes.s3 } }
  const response = await f.request(
    'PATCH',
    '/api/admin/storage',
    config,
    f.owner,
  )
  assert.equal(response.statusCode, 200, response.body)
}
async function clear() {
  const { deleteStoredFile } = await import('../src/storage.ts')
  for (const file of (await f.query('SELECT * FROM media_assets')).rows)
    await deleteStoredFile(f.uploadRoot, file)
  await f.query('DELETE FROM media_assets')
  await f.query('DELETE FROM storage_alerts')
  await f.query('DELETE FROM notifications')
  failUploads = false
  await configure({
    localMaxBytes: 0,
    preference: 'local',
    recycleBytes: 100,
    s3: {
      enabled: false,
      accessMode: 'proxy',
      publicBaseUrl: '',
      prefix: 'forum/',
    },
  })
}
before(async () => {
  process.env.STORAGE_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  f = await createManagementFixture()
  s3 = await provider()
  endpoint = `http://127.0.0.1:${s3.server.address().port}`
  config = (
    await f.request('GET', '/api/admin/storage', undefined, f.owner)
  ).json().settings
  await configure({
    s3: {
      endpoint,
      bucket: 'test',
      accessKeyId: 'fixture-access',
      secretAccessKey: 'fixture-secret',
      capacityBytes: 100000,
      region: 'auto',
      prefix: 'forum/',
      forcePathStyle: true,
    },
  })
  pack = (
    await f.request(
      'POST',
      '/api/admin/emoji-packs',
      { name: '受保护表情' },
      f.owner,
    )
  ).json()
})
async function provider() {
  const s3 = Fastify()
  s3.addContentTypeParser('*', { parseAs: 'buffer' }, (req, body, done) =>
    done(null, body),
  )
  s3.route({
    method: ['PUT', 'GET', 'HEAD', 'DELETE'],
    url: '/*',
    handler: async (req, reply) => {
      const key = new URL(req.url, 'http://fixture').pathname
      requests.push({
        port: req.port,
        method: req.method,
        access: req.headers.authorization?.match(/Credential=([^/]+)/)?.[1],
        key: req.url,
        signed: req.headers.authorization?.startsWith('AWS4-HMAC-SHA256'),
      })
      if (req.method === 'PUT') {
        if (failUploads || key.startsWith('/unavailable/'))
          return reply
            .code(403)
            .type('application/xml')
            .send(
              '<Error><Code>AccessDenied</Code><Message>denied</Message></Error>',
            )
        objects.set(key, Buffer.from(req.body))
        return reply.header('ETag', '"fixture"').send('')
      }
      if (req.method === 'DELETE') {
        if (failDeletes.has(key)) return reply.code(403).send('')
        objects.delete(key)
        return reply.code(204).send()
      }
      if (!objects.has(key)) return reply.code(404).send('')
      return reply.type('image/png').send(objects.get(key))
    },
  })
  await s3.listen({ host: '127.0.0.1', port: 0 })
  return s3
}
after(async () => {
  await s3?.close()
  await f?.close()
})

test('access migration preserves legacy settings and locations and defaults to proxy', async () => {
  const original = (
    await f.query(
      "SELECT setting_value FROM app_settings WHERE setting_key='media_storage'",
    )
  ).rows[0].setting_value
  assert.equal(original.s3.accessMode, 'proxy')
  assert.equal(original.s3.publicBaseUrl, '')
  const legacyS3 = { ...original.s3 }
  delete legacyS3.accessMode
  delete legacyS3.publicBaseUrl
  const location = (
    await f.query(
      'INSERT INTO storage_locations(config) VALUES($1) RETURNING id',
      [legacyS3],
    )
  ).rows[0]
  await f.query(
    "UPDATE app_settings SET setting_value=$1 WHERE setting_key='media_storage'",
    [{ ...original, s3: legacyS3 }],
  )
  await f.query(
    await readFile('migrations/024_object_storage_access.sql', 'utf8'),
  )
  assert.deepEqual(
    (
      await f.query(
        "SELECT setting_value FROM app_settings WHERE setting_key='media_storage'",
      )
    ).rows[0].setting_value,
    original,
  )
  assert.deepEqual(
    (
      await f.query('SELECT config FROM storage_locations WHERE id=$1', [
        location.id,
      ])
    ).rows[0].config,
    original.s3,
  )
  await f.query('DELETE FROM storage_locations WHERE id=$1', [location.id])
})

test('storage permissions, encrypted credentials, keep existing media-settings contract and probe cleanup', async () => {
  const mediaManager = f.managers.find((m) => m.permission === 'media.manage')
  const other = f.managers.find((m) => m.permission === 'settings.manage')
  assert.equal(
    (await f.request('GET', '/api/admin/storage', undefined, other)).statusCode,
    403,
  )
  assert.equal(
    (await f.request('PATCH', '/api/admin/storage', config, other)).statusCode,
    403,
  )
  assert.equal(
    (await f.request('POST', '/api/admin/storage/test', config, other))
      .statusCode,
    403,
  )
  const read = await f.request(
    'GET',
    '/api/admin/storage',
    undefined,
    mediaManager,
  )
  assert.equal(read.statusCode, 200, read.body)
  assert.equal(read.json().settings.s3.accessKeyId, '')
  assert.equal(read.json().settings.s3.secretAccessKey, '')
  assert.equal(read.json().settings.s3.hasCredentials, true)
  assert.ok(read.json().status.disks.some((d) => d.uploadDisk))
  const saved = (
    await f.query(
      "SELECT setting_value FROM app_settings WHERE setting_key='media_storage'",
    )
  ).rows[0].setting_value
  assert.ok(!JSON.stringify(saved).includes('fixture-secret'))
  assert.ok(!JSON.stringify(saved).includes('fixture-access'))
  assert.ok(
    !(
      await f.query(
        "SELECT details FROM audit_events WHERE action_key='media.storage_settings'",
      )
    ).rows.some((r) => JSON.stringify(r).includes('fixture-secret')),
  )
  await configure({ s3: { accessKeyId: '', secretAccessKey: '' } })
  const probe = await f.request(
    'POST',
    '/api/admin/storage/test',
    config,
    mediaManager,
  )
  assert.equal(probe.statusCode, 200, probe.body)
  assert.equal(objects.size, 0)
  assert.ok(requests.every((r) => r.signed))
  const old = (
    await f.request('GET', '/api/admin/media-settings', undefined, f.owner)
  ).json()
  assert.equal(
    (
      await f.request(
        'PATCH',
        '/api/admin/media-settings',
        { mediaLimits: old.media_limits, remoteEmoji: old.remote_emoji },
        f.owner,
      )
    ).statusCode,
    200,
  )
  const invalid = await f.request(
    'PATCH',
    '/api/admin/storage',
    { ...config, preference: 's3', s3: { ...config.s3, enabled: false } },
    f.owner,
  )
  assert.equal(invalid.statusCode, 400)
})

test('local limit switches to private S3, stable URL serves bytes, delete removes the right object', async () => {
  await clear()
  await configure({
    localMaxBytes: png.length,
    s3: { enabled: true, capacityBytes: 1000 },
  })
  const first = await upload(),
    second = await upload()
  assert.equal(first.statusCode, 201, first.body)
  assert.equal(second.statusCode, 201, second.body)
  assert.equal(first.json().storage_backend, 'local')
  assert.equal(second.json().storage_backend, 's3')
  assert.deepEqual(
    await readFile(join(f.uploadRoot, first.json().storage_key)),
    png,
  )
  const read = await f.app.inject({ method: 'GET', url: second.json().url })
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.rawPayload, png)
  const head = await f.app.inject({ method: 'HEAD', url: second.json().url })
  assert.equal(head.statusCode, 200)
  assert.equal(head.headers['content-length'], String(png.length))
  const status = (
    await f.request('GET', '/api/admin/storage', undefined, f.owner)
  ).json().status
  assert.equal(status.local.usedBytes, png.length)
  assert.equal(status.s3.usedBytes, png.length)
  assert.equal(status.totalFreeBytes, 1000 - png.length)
  assert.equal(
    (
      await f.request(
        'DELETE',
        `/api/admin/media/${second.json().id}`,
        undefined,
        f.owner,
      )
    ).statusCode,
    200,
  )
  assert.equal(objects.size, 0)
})

test('S3 preference falls back to local; disabled or changed config preserves existing object reads', async () => {
  await clear()
  await configure({
    localMaxBytes: 1000,
    preference: 's3',
    s3: { enabled: true, capacityBytes: png.length },
  })
  const first = await upload(),
    second = await upload()
  assert.equal(first.json().storage_backend, 's3')
  assert.equal(second.json().storage_backend, 'local')
  await configure({
    preference: 'local',
    s3: { enabled: false, bucket: 'different' },
  })
  assert.equal(
    (await f.app.inject({ method: 'GET', url: first.json().url })).statusCode,
    200,
  )
  await configure({ s3: { bucket: 'test' } })
})

test('presigned reads redirect GET and HEAD without proxying bytes and preserve recorded object keys', async () => {
  await clear()
  await configure({
    preference: 's3',
    s3: { enabled: true, capacityBytes: 10000 },
  })
  const image = (await upload()).json()
  await configure({ s3: { accessMode: 'presigned', prefix: 'new-prefix/' } })
  const before = requests.length
  const get = await f.app.inject({ method: 'GET', url: image.url })
  const head = await f.app.inject({ method: 'HEAD', url: image.url })
  assert.equal(
    requests.length,
    before,
    'issuing redirects must not fetch from S3',
  )
  for (const response of [get, head]) {
    assert.equal(response.statusCode, 302, response.body)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.rawPayload.length, 0)
    const url = new URL(response.headers.location)
    assert.equal(url.origin, endpoint)
    assert.equal(url.pathname, `/test/forum/${image.storage_key}`)
    assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256')
    assert.equal(url.searchParams.get('X-Amz-Expires'), '900')
    assert.ok(
      url.searchParams.get('X-Amz-Credential').startsWith('fixture-access/'),
    )
    assert.match(url.searchParams.get('X-Amz-Signature'), /^[a-f0-9]{64}$/)
    assert.ok(!url.href.includes('fixture-secret'))
  }
  assert.notEqual(
    new URL(get.headers.location).searchParams.get('X-Amz-Signature'),
    new URL(head.headers.location).searchParams.get('X-Amz-Signature'),
    'HEAD must be signed for its actual method',
  )
  assert.deepEqual(
    Buffer.from(await (await fetch(get.headers.location)).arrayBuffer()),
    png,
  )
  assert.equal(
    (await fetch(head.headers.location, { method: 'HEAD' })).status,
    200,
  )
  await configure({ preference: 'local', s3: { enabled: false } })
  assert.equal(
    (await f.app.inject({ method: 'GET', url: image.url })).statusCode,
    302,
  )
  await configure({ s3: { accessMode: 'proxy' } })
  const proxy = await f.app.inject({ method: 'GET', url: image.url })
  assert.equal(proxy.statusCode, 200)
  assert.deepEqual(proxy.rawPayload, png)
})

test('public domain reads append the recorded key, support paths, and retain other buckets access modes', async () => {
  await clear()
  await configure({
    preference: 's3',
    s3: { enabled: true, capacityBytes: 10000 },
  })
  const image = (await upload()).json()
  await configure({
    s3: { accessMode: 'public', publicBaseUrl: `${endpoint}/test/` },
  })
  const before = requests.length
  const get = await f.app.inject({ method: 'GET', url: image.url })
  const head = await f.app.inject({ method: 'HEAD', url: image.url })
  assert.equal(requests.length, before)
  for (const response of [get, head]) {
    assert.equal(response.statusCode, 302, response.body)
    assert.equal(
      response.headers.location,
      `${endpoint}/test/forum/${image.storage_key}`,
    )
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.rawPayload.length, 0)
  }
  assert.deepEqual(
    Buffer.from(await (await fetch(get.headers.location)).arrayBuffer()),
    png,
  )
  const specialKey = '图片/space #+?.png'
  const encodedKey = specialKey.split('/').map(encodeURIComponent).join('/')
  objects.delete(`/test/forum/${image.storage_key}`)
  objects.set(`/test/${encodedKey}`, png)
  await f.query(
    "UPDATE media_assets SET storage_location=jsonb_set(storage_location,'{key}',$2::jsonb) WHERE id=$1",
    [image.id, JSON.stringify(specialKey)],
  )
  const encoded = await f.app.inject({ method: 'GET', url: image.url })
  assert.equal(encoded.headers.location, `${endpoint}/test/${encodedKey}`)
  assert.deepEqual(
    Buffer.from(await (await fetch(encoded.headers.location)).arrayBuffer()),
    png,
  )
  await configure({
    s3: { bucket: 'another', accessMode: 'presigned', publicBaseUrl: '' },
  })
  const another = (await upload()).json()
  assert.ok(
    new URL(
      (await f.app.inject({ method: 'GET', url: another.url })).headers
        .location,
    ).pathname.startsWith('/another/'),
  )
  assert.equal(
    (await f.app.inject({ method: 'GET', url: image.url })).headers.location,
    encoded.headers.location,
  )
  await configure({
    preference: 'local',
    s3: {
      enabled: false,
      bucket: 'test',
      accessMode: 'public',
      publicBaseUrl: `${endpoint}/test`,
    },
  })
  assert.equal(
    (await f.app.inject({ method: 'GET', url: image.url })).headers.location,
    encoded.headers.location,
  )
})

test('access settings validate URLs and preserve mode when original API callers omit new fields', async () => {
  await clear()
  for (const changes of [
    { accessMode: 'unknown' },
    { accessMode: 'public', publicBaseUrl: '' },
    ...[
      'javascript:alert(1)',
      'ftp://images.example.test',
      'https://user:password@images.example.test',
      'https://images.example.test/?token=x',
      'https://images.example.test/#fragment',
      'https://images.example.test/?',
      'https://images.example.test/#',
    ].map((publicBaseUrl) => ({ accessMode: 'public', publicBaseUrl })),
  ]) {
    const response = await f.request(
      'PATCH',
      '/api/admin/storage',
      { ...config, s3: { ...config.s3, ...changes } },
      f.owner,
    )
    assert.equal(response.statusCode, 400, response.body)
  }
  await configure({
    s3: {
      accessMode: 'public',
      publicBaseUrl: 'https://images.example.test/bucket',
    },
  })
  const legacy = structuredClone(config)
  delete legacy.s3.accessMode
  delete legacy.s3.publicBaseUrl
  const response = await f.request(
    'PATCH',
    '/api/admin/storage',
    legacy,
    f.owner,
  )
  assert.equal(response.statusCode, 200, response.body)
  const read = (
    await f.request('GET', '/api/admin/storage', undefined, f.owner)
  ).json().settings
  assert.equal(read.s3.accessMode, 'public')
  assert.equal(read.s3.publicBaseUrl, 'https://images.example.test/bucket')
  const audit = (await f.request('GET', '/api/admin/audit', undefined, f.owner))
    .json()
    .find((entry) => entry.action_key === 'media.storage_settings')
  assert.ok(
    audit.summary.lines.includes('对象存储图片访问方式：自定义域名公开访问'),
  )
  assert.ok(!JSON.stringify(audit).includes('fixture-secret'))
})

test('access mode changes roll back for both stored locations and current settings if audit fails', async () => {
  await clear()
  await configure({
    preference: 's3',
    s3: { enabled: true, capacityBytes: 10000 },
  })
  const image = (await upload()).json()
  await f.query(
    `CREATE FUNCTION fail_storage_access_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action_key='media.storage_settings' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$`,
  )
  await f.query(
    'CREATE TRIGGER fail_storage_access_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_storage_access_audit()',
  )
  try {
    const response = await f.request(
      'PATCH',
      '/api/admin/storage',
      { ...config, s3: { ...config.s3, accessMode: 'presigned' } },
      f.owner,
    )
    assert.equal(response.statusCode, 500)
    assert.equal(
      (await f.request('GET', '/api/admin/storage', undefined, f.owner)).json()
        .settings.s3.accessMode,
      'proxy',
    )
    const read = await f.app.inject({ method: 'GET', url: image.url })
    assert.equal(read.statusCode, 200, read.body)
    assert.deepEqual(read.rawPayload, png)
  } finally {
    await f.query('DROP TRIGGER fail_storage_access_audit ON audit_events')
    await f.query('DROP FUNCTION fail_storage_access_audit()')
  }
})

test('95% alerts reach only active media managers, deduplicate and rearm after recovery', async () => {
  await clear()
  await configure({ localMaxBytes: png.length })
  const first = await upload()
  assert.equal(first.statusCode, 201, first.body)
  const { monitorStorage } = await import('../src/storage.ts')
  await monitorStorage(f.uploadRoot)
  let notices = await f.query(
    "SELECT * FROM notifications WHERE kind='storage'",
  )
  assert.equal(notices.rowCount, 1)
  const recipients = (
    await f.query(
      'SELECT user_uid FROM notification_recipients WHERE notification_id=$1',
      [notices.rows[0].id],
    )
  ).rows
    .map((r) => r.user_uid)
    .sort()
  assert.deepEqual(
    recipients,
    [
      f.owner.user.uid,
      f.managers.find((m) => m.permission === 'media.manage').user.uid,
    ].sort(),
  )
  await configure({ localMaxBytes: 1000 })
  await configure({ localMaxBytes: png.length })
  assert.equal(
    (await f.query("SELECT * FROM notifications WHERE kind='storage'"))
      .rowCount,
    2,
  )
  await clear()
  await configure({
    localMaxBytes: png.length,
    s3: { enabled: true, capacityBytes: png.length },
  })
  await upload()
  assert.equal(
    (await f.query("SELECT * FROM notifications WHERE kind='storage'"))
      .rowCount,
    0,
  )
  await upload()
  notices = await f.query("SELECT * FROM notifications WHERE kind='storage'")
  assert.equal(notices.rowCount, 1)
  assert.ok(notices.rows[0].title.includes('对象'))
})

test('all full: oldest-first batch, protected emoji/avatar/icon survive, references replaced and audited', async () => {
  await clear()
  const emoji = await upload(
    `/api/admin/media?collection=emoji&packId=${pack.id}`,
  )
  const avatar = await upload('/api/me/avatar')
  const oldAvatar = (
    await f.query("SELECT * FROM media_assets WHERE collection='avatar'")
  ).rows[0]
  const nextAvatar = await upload('/api/me/avatar')
  const icon = await upload('/api/admin/site-icon')
  const first = await upload(),
    second = await upload(),
    third = await upload()
  for (const result of [emoji, avatar, nextAvatar, icon, first, second, third])
    assert.equal(result.statusCode, 201, result.body)
  await f.query(
    "UPDATE media_assets SET created_at=created_at-INTERVAL '1 day' WHERE id=$1",
    [first.json().id],
  )
  const category = (await f.request('GET', '/api/categories')).json()[0]
  const post = await f.request(
    'POST',
    '/api/posts',
    {
      title: '回收引用替换测试',
      categoryId: category.id,
      body: {
        blocks: [{ type: 'image', data: { file: { url: first.json().url } } }],
      },
    },
    f.owner,
  )
  assert.equal(post.statusCode, 201, post.body)
  const usage = (
    await f.query('SELECT SUM(byte_size)::int AS bytes FROM media_assets')
  ).rows[0].bytes
  await configure({ localMaxBytes: usage, recycleBytes: png.length * 2 })
  const result = await upload()
  assert.equal(result.statusCode, 201, result.body)
  const remaining = (await f.query('SELECT id FROM media_assets')).rows.map(
    (r) => r.id,
  )
  assert.ok(!remaining.includes(first.json().id))
  assert.ok(!remaining.includes(second.json().id))
  assert.ok(remaining.includes(third.json().id))
  assert.ok(remaining.includes(oldAvatar.id))
  assert.ok(remaining.includes(emoji.json().id))
  assert.ok(remaining.includes(icon.json().id))
  assert.equal(
    (await f.query('SELECT body FROM posts WHERE id=$1', [post.json().post.id]))
      .rows[0].body.blocks[0].data.file.url,
    '/deleted-image.png',
  )
  assert.equal(
    (
      await f.query(
        "SELECT * FROM audit_events WHERE action_key='media.auto_recycle'",
      )
    ).rowCount,
    2,
  )
  assert.equal((await f.query('SELECT * FROM storage_deletions')).rowCount, 0)
})

test('protected-only full storage rejects uploads; S3 errors do not evict images', async () => {
  await clear()
  const avatar = await upload('/api/me/avatar')
  assert.equal(avatar.statusCode, 201)
  await configure({ localMaxBytes: png.length })
  const failed = await upload()
  assert.equal(failed.statusCode, 507, failed.body)
  assert.equal((await f.query('SELECT * FROM media_assets')).rowCount, 1)
  await configure({
    localMaxBytes: 1000,
    preference: 's3',
    s3: { enabled: true, capacityBytes: 1000 },
  })
  failUploads = true
  const outage = await upload()
  assert.equal(outage.statusCode, 502, outage.body)
  assert.equal((await f.query('SELECT * FROM media_assets')).rowCount, 1)
  failUploads = false
})

test('concurrent uploads respect shared local quota and use S3 without over-allocation', async () => {
  await clear()
  await configure({
    localMaxBytes: png.length,
    s3: { enabled: true, capacityBytes: 10000 },
  })
  const results = await Promise.all(Array.from({ length: 16 }, () => upload()))
  for (const result of results)
    assert.equal(result.statusCode, 201, result.body)
  assert.equal(
    results.filter((r) => r.json().storage_backend === 'local').length,
    1,
  )
  assert.equal(
    results.filter((r) => r.json().storage_backend === 's3').length,
    15,
  )
  assert.equal((await readdir(f.uploadRoot)).length, 1)
})

test('S3 recycling follows global age and removes only reclaimed objects', async () => {
  await clear()
  await configure({
    localMaxBytes: png.length,
    s3: { enabled: true, capacityBytes: png.length * 2 },
    recycleBytes: png.length,
  })
  const local = await upload(),
    older = await upload(),
    newer = await upload()
  await f.query(
    "UPDATE media_assets SET created_at=NOW()-INTERVAL '5 days' WHERE id=$1",
    [older.json().id],
  )
  const before = objects.size
  const result = await upload()
  assert.equal(result.statusCode, 201, result.body)
  assert.equal(result.json().storage_backend, 's3')
  assert.equal(
    (
      await f.query('SELECT id FROM media_assets WHERE id=$1', [
        older.json().id,
      ])
    ).rowCount,
    0,
  )
  assert.equal(
    (
      await f.query('SELECT id FROM media_assets WHERE id=ANY($1::uuid[])', [
        [local.json().id, newer.json().id],
      ])
    ).rowCount,
    2,
  )
  assert.equal(objects.size, before)
  assert.ok(
    ![...objects.keys()].some((key) => key.endsWith(older.json().storage_key)),
  )
})

test('post/reply attachments use S3, pending batch bytes count, failed publication removes files', async () => {
  await clear()
  await configure({
    localMaxBytes: 1,
    s3: { enabled: true, capacityBytes: png.length * 3 },
  })
  const category = (await f.request('GET', '/api/categories')).json()[0]
  const multipart = (payload, count) =>
    Buffer.concat([
      Buffer.from(
        `--submit\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n`,
      ),
      ...Array.from({ length: count }, (_, i) =>
        Buffer.concat([
          Buffer.from(
            `--submit\r\nContent-Disposition: form-data; name="draft:image-${i}"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          png,
          Buffer.from('\r\n'),
        ]),
      ),
      Buffer.from('--submit--\r\n'),
    ])
  const body = {
    blocks: [0, 1].map((i) => ({
      type: 'image',
      data: { file: { url: `draft:image-${i}` } },
    })),
  }
  const post = await f.app.inject({
    method: 'POST',
    url: '/api/posts',
    headers: {
      authorization: `Bearer ${f.owner.token}`,
      'content-type': 'multipart/form-data; boundary=submit',
    },
    payload: multipart(
      { categoryId: category.id, title: 'S3 附件测试', body },
      2,
    ),
  })
  assert.equal(post.statusCode, 201, post.body)
  assert.equal(objects.size, 2)
  const replyBody = {
    blocks: [{ type: 'image', data: { file: { url: 'draft:image-0' } } }],
  }
  const reply = await f.app.inject({
    method: 'POST',
    url: `/api/posts/${post.json().post.id}/replies`,
    headers: {
      authorization: `Bearer ${f.owner.token}`,
      'content-type': 'multipart/form-data; boundary=submit',
    },
    payload: multipart({ body: replyBody }, 1),
  })
  assert.equal(reply.statusCode, 201, reply.body)
  assert.equal(objects.size, 3)
  const previousKeys = [...objects.keys()].sort()
  const previousPost = (
    await f.query('SELECT body FROM posts WHERE id=$1', [post.json().post.id])
  ).rows[0].body
  const previousAudit = (
    await f.query(
      "SELECT id FROM audit_events WHERE action_key='media.auto_recycle'",
    )
  ).rowCount
  const failed = await f.app.inject({
    method: 'POST',
    url: `/api/posts/00000000-0000-4000-8000-000000000001/replies`,
    headers: {
      authorization: `Bearer ${f.owner.token}`,
      'content-type': 'multipart/form-data; boundary=submit',
    },
    payload: multipart({ body: replyBody }, 1),
  })
  assert.equal(failed.statusCode, 404, failed.body)
  assert.deepEqual([...objects.keys()].sort(), previousKeys)
  assert.deepEqual(
    (await f.query('SELECT body FROM posts WHERE id=$1', [post.json().post.id]))
      .rows[0].body,
    previousPost,
  )
  assert.equal(
    (
      await f.query(
        "SELECT id FROM audit_events WHERE action_key='media.auto_recycle'",
      )
    ).rowCount,
    previousAudit,
  )
  assert.equal((await f.query('SELECT * FROM storage_deletions')).rowCount, 0)
})

const overview = async () =>
  (await f.request('GET', '/api/admin/storage', undefined, f.owner)).json()
async function saveBuckets(buckets, changes = {}, status = 200) {
  const response = await f.request(
    'PATCH',
    '/api/admin/storage',
    {
      localMaxBytes: 1,
      preference: 's3',
      recycleBytes: png.length,
      buckets,
      ...changes,
    },
    f.owner,
  )
  assert.equal(response.statusCode, status, response.body)
}
function destination(bucket, changes = {}) {
  return {
    ...config.s3,
    bucket,
    enabled: true,
    capacityBytes: png.length,
    prefix: 'forum/',
    accessMode: 'proxy',
    publicBaseUrl: '',
    accessKeyId: 'fixture-' + bucket,
    secretAccessKey: 'private-' + bucket,
    ...changes,
  }
}

test('independent providers: probe, quotas, credentials, alerts, order, historical reads and deletes', async (t) => {
  await clear()
  const other = await provider()
  t.after(async () => {
    await saveBuckets([], { preference: 'local' })
    await other.close()
  })
  const a = destination('east', { label: '东区' })
  const b = destination('west', {
    label: '西区',
    endpoint: `http://127.0.0.1:${other.server.address().port}`,
    prefix: 'other/',
  })
  await saveBuckets([a, b])
  const first = (await upload()).json()
  const second = (await upload()).json()
  assert.ok(objects.has('/east/forum/' + first.storage_key))
  assert.ok(objects.has('/west/other/' + second.storage_key))
  assert.notEqual(first.storage_location.id, second.storage_location.id)
  const view = await overview()
  const library = (
    await f.request('GET', '/api/admin/media/search', undefined, f.owner)
  ).json()
  assert.deepEqual(library.items.map((asset) => asset.storage_label).sort(), [
    '东区',
    '西区',
  ])
  assert.deepEqual(
    view.status.buckets.map((row) => row.usedBytes),
    [png.length, png.length],
  )
  assert.equal(view.status.totalFreeBytes, 1)
  assert.ok(
    view.buckets.every(
      (row) => row.hasCredentials && !row.accessKeyId && !row.secretAccessKey,
    ),
  )
  assert.doesNotMatch(JSON.stringify(view), /private-west|fixture-west/)
  for (const sql of [
    "SELECT setting_value FROM app_settings WHERE setting_key='media_storage'",
    "SELECT details FROM audit_events WHERE action_key='media.storage_settings'",
    'SELECT config FROM storage_locations',
  ])
    assert.doesNotMatch(
      JSON.stringify((await f.query(sql)).rows),
      /private-west|fixture-west/,
    )
  const alerts = (
    await f.query("SELECT title FROM notifications WHERE kind='storage'")
  ).rows
  assert.equal(alerts.length, 2)
  assert.ok(alerts.some((r) => r.title.includes('西区')))
  const [east, west] = view.buckets
  const probe = await f.request(
    'POST',
    '/api/admin/storage/test',
    { bucket: west },
    f.owner,
  )
  assert.equal(probe.statusCode, 200, probe.body)
  assert.ok(
    requests
      .slice(-3)
      .every(
        (r) =>
          r.access === 'fixture-west' && r.port === other.server.address().port,
      ),
  )
  assert.equal(objects.size, 2)
  const larger = { ...west, capacityBytes: 5 * png.length, prefix: 'later/' }
  await saveBuckets(
    [
      larger,
      { ...east, capacityBytes: png.length * 2, accessMode: 'presigned' },
    ],
    { revision: view.settings.revision },
  )
  await saveBuckets([a], { revision: view.settings.revision }, 409)
  const third = (await upload()).json()
  assert.ok(objects.has('/west/later/' + third.storage_key))
  assert.equal(requests.at(-1).access, 'fixture-west')
  const redirect = await f.app.inject({ method: 'GET', url: first.url })
  assert.equal(redirect.statusCode, 302)
  assert.match(redirect.headers.location, /fixture-east/)
  assert.deepEqual(
    (await f.app.inject({ method: 'GET', url: second.url })).rawPayload,
    png,
  )
  const legacy = (await overview()).settings
  const patch = await f.request('PATCH', '/api/admin/storage', legacy, f.owner)
  assert.equal(patch.statusCode, 200)
  assert.equal((await overview()).buckets.length, 2)
  await saveBuckets([{ ...larger, enabled: false }, east])
  assert.equal((await overview()).status.totalFreeBytes, 1)
  // The now-disabled provider is excluded even if it has the oldest file.
  await f.query(
    "UPDATE media_assets SET created_at=NOW()-INTERVAL '1 day' WHERE id=$1",
    [second.id],
  )
  const fourth = (await upload()).json()
  assert.ok(objects.has('/east/forum/' + fourth.storage_key))
  assert.ok(objects.has('/west/other/' + second.storage_key))
  await saveBuckets([east])
  assert.deepEqual(
    (await f.app.inject({ method: 'GET', url: second.url })).rawPayload,
    png,
  )
  for (const image of [second, third, fourth]) {
    const removed = await f.request(
      'DELETE',
      '/api/admin/media/' + image.id,
      undefined,
      f.owner,
    )
    assert.equal(removed.statusCode, 200, removed.body)
  }
  assert.equal(objects.size, 0)
})

test('same bucket name on different endpoints is valid; aliases and credential reuse across destinations are rejected', async () => {
  await clear()
  const a = destination('photos')
  const b = destination('photos', { endpoint: endpoint + '/provider-b' })
  await saveBuckets([a, b])
  const [saved] = (await overview()).buckets
  await saveBuckets(
    [a, { ...a, endpoint: endpoint + '/', prefix: 'alias/' }],
    {},
    400,
  )
  await saveBuckets([{ ...saved, endpoint: endpoint + '/changed' }], {}, 400)
  await saveBuckets([{ ...saved, bucket: 'new' }], {}, 400)
  await saveBuckets([], {}, 400)
  assert.equal((await overview()).buckets.length, 2)
  await saveBuckets([], { preference: 'local' })
})

test('an outage can use the next available bucket; failed writes roll back full-bucket recycling', async () => {
  await clear()
  await saveBuckets([destination('unavailable'), destination('healthy')])
  const original = (await upload()).json()
  assert.ok(objects.has('/healthy/forum/' + original.storage_key))
  await saveBuckets([destination('healthy')])
  failUploads = true
  try {
    const failed = await upload()
    assert.equal(failed.statusCode, 502, failed.body)
    assert.equal(objects.size, 1)
    assert.deepEqual(
      (await f.app.inject({ method: 'GET', url: original.url })).rawPayload,
      png,
    )
    assert.equal((await f.query('SELECT * FROM storage_deletions')).rowCount, 0)
    assert.equal(
      (await f.query('SELECT id FROM media_assets')).rows[0].id,
      original.id,
    )
  } finally {
    failUploads = false
    await saveBuckets([], { preference: 'local' })
  }
})

test('failed physical deletion stays charged only to its bucket and cannot block cleanup elsewhere', async () => {
  await clear()
  await saveBuckets([destination('slow'), destination('fast')])
  const first = (await upload()).json()
  const second = (await upload()).json()
  failDeletes.add('/slow/forum/' + first.storage_key)
  try {
    for (const image of [first, second]) {
      const response = await f.request(
        'DELETE',
        '/api/admin/media/' + image.id,
        undefined,
        f.owner,
      )
      assert.equal(response.statusCode, 200, response.body)
    }
    assert.equal(objects.size, 1)
    assert.deepEqual(
      (await overview()).status.buckets.map((b) => b.usedBytes),
      [png.length, 0],
    )
  } finally {
    failDeletes.clear()
    const { flushStorageDeletions } = await import('../src/storage.ts')
    await flushStorageDeletions(f.uploadRoot)
    await saveBuckets([], { preference: 'local' })
  }
  assert.equal(objects.size, 0)
})

test('disk inventory is optional, shares the management guard and coalesces concurrent requests', async () => {
  const fast = (await f.request('GET', '/api/admin/storage?disks=0', undefined, f.owner)).json()
  assert.ok(fast.status.local.capacityBytes > 0)
  assert.equal(fast.status.disks, undefined)
  assert.equal(fast.status.serverFreeBytes, undefined)
  const path = '/api/admin/storage/disks'
  const other = f.managers.find((m) => m.permission === 'settings.manage')
  assert.equal((await f.request('GET', path, undefined, other)).statusCode, 403)
  const full = await overview()
  const inventory = (await f.request('GET', path, undefined, f.owner)).json()
  assert.ok(inventory.disks.some((disk) => disk.uploadDisk))
  assert.deepEqual(inventory.disks.map((disk) => disk.name), full.status.disks.map((disk) => disk.name))
  assert.equal(inventory.serverFreeBytes, inventory.disks.reduce((sum, disk) => sum + disk.freeBytes, 0))
  const { serverDisks } = await import('../src/storage.ts')
  const first = serverDisks(f.uploadRoot)
  assert.equal(first, serverDisks(f.uploadRoot))
  await first
  assert.equal(first, serverDisks(f.uploadRoot))
})

test('a failed multi-image transaction never retires another image from its own batch', async () => {
  await clear()
  await saveBuckets([destination('limited')])
  const { withStorageWrite } = await import('../src/storage.ts')
  const source = { path: join(f.uploadRoot, '..', 'batch.png'), bytes: png.length }
  await writeFile(source.path, png)
  await assert.rejects(
    withStorageWrite(f.uploadRoot, async (client, store) => {
      const first = await store('draft-1.png', source, 'image/png')
      await client.query(
        `INSERT INTO media_assets(storage_key,original_name,mime_type,byte_size,storage_backend,storage_location)
          VALUES('draft-1.png','sample','image/png',$1,'s3',$2)`,
        [png.length, first.storage_location],
      )
      await store('draft-2.png', source, 'image/png')
    }),
    { statusCode: 507 },
  )
  assert.equal(objects.size, 0)
  assert.equal((await f.query('SELECT * FROM media_assets')).rowCount, 0)
  await saveBuckets([], { preference: 'local' })
})
