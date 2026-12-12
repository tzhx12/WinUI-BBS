import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { constants } from 'node:fs'
import { copyFile, link, readFile, statfs, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { PoolClient } from 'pg'
import { pool, query, inTransaction } from './db.js'
import { decryptStorageSecret } from './secrets.js'
import { replaceDeletedImages } from './media.js'
import {
  bucketKey,
  locationIds,
  readStorageSettings,
  storageError,
  type StorageSettings,
  type S3Settings,
} from './storageSettings.js'

export type StoredFile = {
  storage_key: string
  byte_size: string | number
  storage_backend: 'local' | 's3'
  storage_location: { id: string; key: string } | null
}
function s3Client(config: S3Settings) {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: decryptStorageSecret(config.accessKeyId),
      secretAccessKey: decryptStorageSecret(config.secretAccessKey),
    },
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 10000, requestTimeout: 30000 },
  })
}
async function withS3<T>(config: S3Settings, action: (client: S3Client) => Promise<T>) {
  const client = s3Client(config)
  try {
    return await action(client)
  } finally {
    client.destroy()
  }
}
export async function testObjectStorage(config: S3Settings) {
  if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey)
    throw storageError('请填写端点、存储桶和凭据', 400)
  // A unique probe verifies read/write/delete permissions without touching existing objects.
  const key = `${config.prefix}.forum-probe-${randomUUID()}`
  try {
    await withS3(config, async (client) => {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: 'forum-storage-check',
          ContentType: 'text/plain',
        }),
      )
      try {
        const result = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }))
        if ((await result.Body?.transformToString()) !== 'forum-storage-check')
          throw new Error('Unexpected probe content')
      } finally {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }))
      }
    })
  } catch {
    throw storageError('对象存储读写检查失败，请检查地址、存储桶和读写删除权限', 502)
  }
}

// Queue once per process, then take the shared lock without exhausting the
// connection pool when another instance is uploading a large batch.
let writer = Promise.resolve()
export async function withStorageLock<T>(work: () => Promise<T>) {
  const previous = writer
  let done!: () => void
  writer = new Promise<void>((resolve) => {
    done = resolve
  })
  await previous
  try {
    for (;;) {
      const client = await pool.connect()
      let destroy = false
      try {
        const result = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock(hashtext('forum-media-storage')) AS locked",
        )
        if (result.rows[0]!.locked) {
          try {
            return await work()
          } finally {
            try {
              await client.query("SELECT pg_advisory_unlock(hashtext('forum-media-storage'))")
            } catch {
              destroy = true
            }
          }
        }
      } finally {
        client.release(destroy)
      }
      await delay(50)
    }
  } finally {
    done()
  }
}

function quota(usedBytes: number, capacityBytes: number) {
  return {
    usedBytes,
    capacityBytes,
    freeBytes: Math.max(0, capacityBytes - usedBytes),
    percent: capacityBytes ? (usedBytes / capacityBytes) * 100 : 0,
  }
}

// Group before joining locations. A batch of attachments needs one accounting
// snapshot, not one scan of the entire media library per file or per provider.
async function capacities(root: string, config: StorageSettings) {
  const [disk, locations, usage] = await Promise.all([
    statfs(root),
    locationIds(),
    query<{ id: string | null; bytes: string }>(
      `SELECT storage_location->>'id' AS id, SUM(byte_size)::text AS bytes FROM (
        SELECT byte_size,storage_location FROM media_assets
        UNION ALL SELECT byte_size,storage_location FROM storage_deletions
      ) assets GROUP BY 1`,
    ),
  ])
  const used = new Map(usage.rows.map((row) => [row.id, Number(row.bytes)]))
  const localBytes = used.get(null) ?? 0
  const diskFreeBytes = disk.bavail * disk.bsize
  const diskTotalBytes = disk.blocks * disk.bsize
  const limit = Math.min(config.localMaxBytes || Number.MAX_SAFE_INTEGER, localBytes + diskFreeBytes)
  const local = {
    backend: 'local' as const,
    ...quota(localBytes, limit),
    diskFreeBytes,
    diskTotalBytes,
    diskPercent: diskTotalBytes ? (1 - diskFreeBytes / diskTotalBytes) * 100 : 100,
  }
  const buckets = config.buckets.map((bucket) => {
    const ids = locations.get(bucketKey(bucket)) ?? []
    const bytes = ids.reduce((sum, id) => sum + (used.get(id) ?? 0), 0)
    return {
      backend: 's3' as const,
      label: bucket.label,
      bucket: bucket.bucket,
      endpoint: bucket.endpoint,
      enabled: bucket.enabled,
      ...quota(bytes, bucket.capacityBytes),
    }
  })
  return { local, buckets, locations }
}

async function listDisks(root: string) {
  if (process.platform === 'win32') {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress",
      ],
      { windowsHide: true, timeout: 10000 },
    )
    const rows = JSON.parse(stdout)
    return (Array.isArray(rows) ? rows : [rows]).map((disk) => ({
      name: disk.DeviceID as string,
      totalBytes: Number(disk.Size),
      freeBytes: Number(disk.FreeSpace),
      uploadDisk: root.toLowerCase().startsWith(String(disk.DeviceID).toLowerCase()),
    }))
  }
  const { stdout } = await promisify(execFile)('df', ['-Pk'], {
    timeout: 10000,
  })
  const rows = stdout
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
  const seen = new Set<string>()
  const disks = rows
    .filter(
      (parts) =>
        parts.length >= 6 &&
        !/^(tmpfs|devtmpfs|udev)$/.test(parts[0]!) &&
        !seen.has(parts[0]!) &&
        seen.add(parts[0]!),
    )
    .map((parts) => ({
      name: parts.slice(5).join(' '),
      totalBytes: Number(parts[1]) * 1024,
      freeBytes: Number(parts[3]) * 1024,
      uploadDisk: false,
    }))
  const upload = disks
    .filter((disk) => root === disk.name || root.startsWith(disk.name.replace(/\/$/, '') + '/'))
    .sort((a, b) => b.name.length - a.name.length)[0]
  if (upload) upload.uploadDisk = true
  return disks
}

let diskCache: { root: string; until: number; pending: ReturnType<typeof listDisks> } | undefined
export function serverDisks(root: string) {
  if (!diskCache || diskCache.root !== root || diskCache.until < Date.now()) {
    const pending = listDisks(root).catch((error) => {
      if (diskCache?.pending === pending) diskCache = undefined
      throw error
    })
    diskCache = { root, until: Date.now() + 30_000, pending }
  }
  return diskCache.pending
}

export async function diskInventory(root: string) {
  const disks = await serverDisks(root).catch(() => [])
  return { disks, serverFreeBytes: disks.reduce((sum, disk) => sum + disk.freeBytes, 0) }
}

export async function storageStatus(root: string, config: StorageSettings, includeDisks: boolean) {
  const [{ local, buckets }, inventory] = await Promise.all([
    capacities(root, config),
    includeDisks ? diskInventory(root) : undefined,
  ])
  return {
    local,
    buckets,
    s3: buckets[0]?.enabled ? buckets[0] : null,
    ...inventory,
    totalFreeBytes: local.freeBytes + buckets.reduce((sum, b) => sum + (b.enabled ? b.freeBytes : 0), 0),
  }
}

export async function monitorStorage(root: string, settings?: StorageSettings) {
  const config = settings ?? (await readStorageSettings())
  const { local, buckets } = await capacities(root, config)
  const enabled = buckets.filter((b) => b.enabled)
  const warnings = enabled.length
    ? enabled.map((b) => ({
        key: 's3:' + bucketKey(b),
        name: `对象存储「${b.label || b.bucket}」`,
        percent: b.percent,
      }))
    : [{ key: 'local', name: '本地存储或所在磁盘', percent: Math.max(local.percent, local.diskPercent) }]
  const full = warnings.filter((b) => b.percent >= 95)
  await inTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('forum-storage-alerts'))")
    await client.query('DELETE FROM storage_alerts WHERE NOT (backend=ANY($1::text[]))', [
      full.map((b) => b.key),
    ])
    for (const { key, name, percent } of full) {
      const sent = await client.query(
        `INSERT INTO storage_alerts(backend) VALUES($1)
        ON CONFLICT(backend) DO UPDATE SET notified_at=NOW() WHERE storage_alerts.notified_at<NOW()-INTERVAL '24 hours' RETURNING backend`,
        [key],
      )
      if (!sent.rowCount) continue
      const notification = await client.query<{ id: string }>(
        `INSERT INTO notifications(title,body,kind)
        VALUES($1,$2,'storage') RETURNING id`,
        [
          `${name.slice(0, 100)}空间即将用尽`,
          `${name}使用率已达到 ${percent.toFixed(1)}%。请前往管理后台“图床与表情 → 存储设置”清理图片或扩容。所有可用存储都满时，继续上传将按时间从早到晚回收普通图片；表情包、头像和站点图标始终保留。`,
        ],
      )
      await client.query(
        `INSERT INTO notification_recipients(notification_id,user_uid)
        SELECT $1,u.uid FROM users u WHERE u.status='active' AND (u.banned_until IS NULL OR u.banned_until<=NOW()) AND EXISTS (
        SELECT 1 FROM group_memberships gm JOIN group_permissions gp ON gp.group_id=gm.group_id
        WHERE gm.user_uid=u.uid AND gp.permission_key='media.manage' AND (gm.expires_at IS NULL OR gm.expires_at>NOW()))`,
        [notification.rows[0]!.id],
      )
    }
  })
}

async function locationConfig(location: NonNullable<StoredFile['storage_location']>) {
  const result = await query<{ config: S3Settings }>('SELECT config FROM storage_locations WHERE id=$1', [
    location.id,
  ])
  if (!result.rows[0]) throw storageError('找不到此图片的对象存储配置')
  return result.rows[0].config
}
export async function deleteStoredFile(root: string, file: StoredFile) {
  if (file.storage_backend === 's3') {
    const config = await locationConfig(file.storage_location!)
    await withS3(config, (client) =>
      client.send(
        new DeleteObjectCommand({
          Bucket: config.bucket,
          Key: file.storage_location!.key,
        }),
      ),
    )
  } else {
    try {
      await unlink(resolve(root, file.storage_key))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
}
export async function queueStorageDeletion(client: PoolClient, file: StoredFile) {
  await client.query(
    `INSERT INTO storage_deletions(storage_key,byte_size,storage_backend,storage_location)
    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [file.storage_key, file.byte_size, file.storage_backend, file.storage_location],
  )
}
export async function flushStorageDeletions(root: string, keys?: string[]) {
  const files = await query<StoredFile>(
    'SELECT * FROM storage_deletions WHERE $1::text[] IS NULL OR storage_key=ANY($1)',
    [keys ?? null],
  )
  // A provider outage must not block cleanup on other providers or turn an
  // already committed user deletion into a failed request.
  const unavailable = new Set<string>()
  const deleted: string[] = []
  for (const file of files.rows) {
    const location = file.storage_location?.id
    if (location && unavailable.has(location)) continue
    try {
      await deleteStoredFile(root, file)
    } catch {
      if (location) unavailable.add(location)
      console.warn('Storage deletion queued for retry:', file.storage_key)
      continue
    }
    deleted.push(file.storage_key)
  }
  if (deleted.length)
    await query('DELETE FROM storage_deletions WHERE storage_key=ANY($1::text[])', [deleted])
}

type Destination = {
  bucket?: S3Settings
  client?: S3Client
  ids: string[]
  capacityBytes: number
  usedBytes: number
}

async function recycleBatch(
  client: PoolClient,
  targets: Destination[],
  excluded: string[],
  batchBytes: number,
) {
  const locations = new Map(targets.flatMap((target) => target.ids.map((id) => [id, target] as const)))
  const local = targets.find((target) => !target.bucket)
  const keys: string[] = []
  let released = 0
  while (released < batchBytes) {
    const candidates = await client.query<StoredFile & { id: string }>(
      `SELECT id, storage_key, storage_backend, storage_location, byte_size FROM media_assets m
       WHERE m.collection='library' AND NOT m.recycle_protected AND NOT m.remote_cached AND m.emoji_pack_id IS NULL
         AND NOT (m.storage_key=ANY($1::text[]))
         AND (($2 AND m.storage_backend='local') OR (m.storage_location->>'id')=ANY($3::text[]))
         AND NOT EXISTS(SELECT 1 FROM users WHERE avatar_url='/uploads/' || m.storage_key)
         AND NOT EXISTS(SELECT 1 FROM app_settings WHERE setting_key='site_icon_url' AND setting_value #>> '{}'='/uploads/' || m.storage_key)
       ORDER BY m.created_at,m.id LIMIT 100 FOR UPDATE OF m`,
      [excluded, Boolean(local), [...locations.keys()]],
    )
    if (!candidates.rowCount) break
    const ids: string[] = []
    for (const row of candidates.rows) {
      const target = row.storage_location ? locations.get(row.storage_location.id) : local
      target!.usedBytes -= Number(row.byte_size)
      released += Number(row.byte_size)
      ids.push(row.id)
      keys.push(row.storage_key)
      if (released >= batchBytes) break
    }
    await client.query(
      `WITH removed AS (
          DELETE FROM media_assets WHERE id=ANY($1::uuid[]) RETURNING *
        ), queued AS (
          INSERT INTO storage_deletions(storage_key,byte_size,storage_backend,storage_location)
          SELECT storage_key,byte_size,storage_backend,storage_location FROM removed
        )
        INSERT INTO audit_events(action_key,target_type,target_id,details)
        SELECT 'media.auto_recycle','media',id::text,jsonb_build_object(
          'storageKey',storage_key,'bytes',byte_size,'backend',storage_backend) FROM removed`,
      [ids],
    )
    if (candidates.rows.length < 100) break
  }
  await replaceDeletedImages(client, keys)
  return keys
}

async function ensureLocation(target: Destination) {
  const bucket = target.bucket!
  // Persist the location independently: a failed submission still needs the
  // destination for its compensating delete after the transaction rolls back.
  if (!target.ids.length) {
    const result = await query<{ id: string }>(
      'INSERT INTO storage_locations(config) VALUES($1) RETURNING id',
      [bucket],
    )
    target.ids.push(result.rows[0]!.id)
  }
}

async function writeObject(target: Destination, key: string, body: Buffer, mime: string) {
  const bucket = target.bucket!
  const objectKey = `${bucket.prefix}${key}`
  target.client ??= s3Client(bucket)
  await target.client.send(
    new PutObjectCommand({
      Bucket: bucket.bucket,
      Key: objectKey,
      Body: body,
      ContentType: mime,
    }),
  )
  return { id: target.ids[0]!, key: objectKey }
}

type StagedImage = { path: string; bytes: number }
type Store = (key: string, source: StagedImage, mime: string) => Promise<StoredFile>

async function publishLocal(source: string, destination: string) {
  // The staged file is immutable. Linking it needs no second file-sized buffer
  // or second copy on the upload disk. Staging is unlinked by the caller.
  try {
    await link(source, destination)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (!['EXDEV', 'ENOTSUP', 'EPERM', 'ENOSYS', 'EACCES'].includes(code ?? '')) throw error
    await copyFile(source, destination, constants.COPYFILE_EXCL)
  }
}

// The metadata, replacement of old references, recycle queue and the caller's
// post/reply are one transaction. No old file is removed until it commits.
export async function withStorageWrite<T>(
  root: string,
  work: (client: PoolClient, store: Store) => Promise<T>,
  excluded: string[] = [],
) {
  return withStorageLock(async () => {
    const config = await readStorageSettings()
    const state = await capacities(root, config)
    const local: Destination = {
      usedBytes: state.local.usedBytes,
      capacityBytes: config.localMaxBytes || Number.MAX_SAFE_INTEGER,
      ids: [],
    }
    const objects: Destination[] = []
    for (const [index, bucket] of config.buckets.entries()) {
      if (!bucket.enabled) continue
      objects.push({
        bucket,
        ids: state.locations.get(bucketKey(bucket)) ?? [],
        usedBytes: state.buckets[index]!.usedBytes,
        capacityBytes: bucket.capacityBytes,
      })
    }
    const targets = config.preference === 's3' ? [...objects, local] : [local, ...objects]
    const files: StoredFile[] = []
    const recycled: string[] = []
    const unavailable = new Set<Destination>()
    let result: T
    try {
      result = await inTransaction(async (client) => {
        const store: Store = async (key, source, mime) => {
          const { bytes } = source
          const fits = (target: Destination) => target.usedBytes + bytes <= target.capacityBytes
          let body: Buffer | undefined
          // Never delete old files to work around a connectivity/permission error.
          while (!targets.some(fits) && !unavailable.size) {
            const usable = targets.filter((t) => t.capacityBytes >= bytes)
            if (!usable.length) break
            const keys = await recycleBatch(
              client,
              usable,
              [...excluded, ...files.map((file) => file.storage_key)],
              config.recycleBytes,
            )
            if (!keys.length) break
            recycled.push(...keys)
          }
          for (const target of targets) {
            if (!fits(target) || unavailable.has(target)) continue
            let location: StoredFile['storage_location'] = null
            if (target.bucket) {
              await ensureLocation(target)
              body ??= await readFile(source.path)
              try {
                location = await writeObject(target, key, body, mime)
              } catch {
                unavailable.add(target)
                continue
              }
            } else {
              // Local fallback is for quota exhaustion, not a failed S3 request.
              if (objects.some((b) => unavailable.has(b))) break
              try {
                await publishLocal(source.path, resolve(root, key))
              } catch (error) {
                const code = (error as NodeJS.ErrnoException).code
                if (code !== 'ENOSPC' && code !== 'EDQUOT') throw error
                unavailable.add(target)
                continue
              }
            }
            target.usedBytes += bytes
            const stored: StoredFile = {
              storage_key: key,
              byte_size: bytes,
              storage_backend: location ? 's3' : 'local',
              storage_location: location,
            }
            files.push(stored)
            return stored
          }
          if (objects.some((b) => unavailable.has(b)))
            throw storageError('对象存储上传失败，请稍后重试或联系管理员', 502)
          throw storageError('存储空间不足，请清理普通图片或扩容；表情包和头像已保留', 507)
        }
        return work(client, store)
      })
    } catch (error) {
      recycled.length = 0 // Rolled back with the caller's transaction.
      // Retain failed compensating deletes for the maintenance worker.
      if (files.length) {
        await inTransaction(async (client) => {
          for (const file of files) await queueStorageDeletion(client, file)
        })
        await flushStorageDeletions(
          root,
          files.map((file) => file.storage_key),
        )
      }
      throw error
    } finally {
      // A notification failure must not make the client retry a committed upload.
      for (const target of objects) target.client?.destroy()
      if (recycled.length)
        await flushStorageDeletions(root, recycled).catch(() =>
          console.warn('Recycled files queued for retry'),
        )
      await monitorStorage(root, config).catch(() => console.warn('Storage capacity check failed'))
    }
    return result
  })
}

export async function getObjectFile(file: StoredFile, config: S3Settings) {
  const client = s3Client(config)
  try {
    const result = await client.send(
      new GetObjectCommand({
        Bucket: config.bucket,
        Key: file.storage_location!.key,
      }),
    )
    const stream = result.Body as import('node:stream').Readable
    stream.once('close', () => client.destroy())
    return stream
  } catch {
    client.destroy()
    throw storageError('对象存储暂时不可用', 502)
  }
}

export async function objectAccessUrl(file: StoredFile, method: 'GET' | 'HEAD', config: S3Settings) {
  const key = file.storage_location!.key
  if (config.accessMode === 'public') {
    const url = new URL(config.publicBaseUrl)
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`
    return url.href
  }
  if (config.accessMode === 'presigned')
    return withS3(config, (client) => {
      const input = { Bucket: config.bucket, Key: key }
      return getSignedUrl(
        client,
        method === 'HEAD' ? new HeadObjectCommand(input) : new GetObjectCommand(input),
        { expiresIn: 15 * 60 },
      )
    })
  return null
}
