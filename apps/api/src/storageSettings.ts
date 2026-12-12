import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { pool } from './db.js'
import { readSettings, saveSettings } from './settings.js'
import { encryptStorageSecret } from './secrets.js'

export const storageError = (message: string, statusCode = 503) =>
  Object.assign(new Error(message), { statusCode })
const bytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const storageUrl = z.union([
  z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .refine((value) => {
      const url = URL.parse(value)
      return url && !url.username && !url.password && !value.includes('?') && !value.includes('#')
    }),
  z.literal(''),
])
const s3Schema = z.object({
  label: z.string().trim().max(80).default(''),
  enabled: z.boolean(),
  endpoint: storageUrl,
  region: z.string().trim().min(1).max(80),
  bucket: z.string().trim().max(255),
  prefix: z
    .string()
    .max(255)
    .regex(/^[\w./-]*$/),
  accessKeyId: z.string().trim().max(500),
  secretAccessKey: z.string().max(2000),
  capacityBytes: bytes,
  forcePathStyle: z.boolean(),
  accessMode: z.enum(['proxy', 'presigned', 'public']),
  publicBaseUrl: storageUrl,
})

const policy = z.object({
  localMaxBytes: bytes,
  preference: z.enum(['local', 's3']),
  recycleBytes: bytes.min(1),
})
// The original endpoint accepts a single s3 object. It updates only the first slot.
const legacy = policy.extend({ s3: s3Schema.partial({ accessMode: true, publicBaseUrl: true }) })
export const storageSchema = z.union([
  policy.extend({ buckets: z.array(s3Schema).max(32), revision: z.string().optional() }),
  legacy.extend({ buckets: z.never().optional() }),
])
export const storageTestSchema = z.union([z.object({ bucket: s3Schema }), legacy])
export type S3Settings = z.infer<typeof s3Schema>
export type StorageSettings = z.infer<typeof policy> & {
  buckets: S3Settings[]
  revision: string
}

const emptyBucket: S3Settings = {
  label: '',
  enabled: false,
  endpoint: '',
  region: 'auto',
  bucket: '',
  prefix: 'forum/',
  accessKeyId: '',
  secretAccessKey: '',
  capacityBytes: 0,
  forcePathStyle: true,
  accessMode: 'proxy',
  publicBaseUrl: '',
}
type Identity = Pick<S3Settings, 'endpoint' | 'bucket'>
function endpoint(value: string) {
  return value ? new URL(value).href.replace(/\/+$/, '') : ''
}
export function bucketKey(bucket: Identity) {
  return JSON.stringify([endpoint(bucket.endpoint), bucket.bucket])
}
export async function readStorageSettings(): Promise<StorageSettings> {
  const { media_storage } = await readSettings(['media_storage'])
  const {
    localMaxBytes,
    preference,
    recycleBytes,
    s3,
    additionalBuckets = [],
    revision = '',
  } = media_storage as z.infer<typeof policy> & {
    s3: S3Settings
    additionalBuckets?: S3Settings[]
    revision?: string
  }
  const first = { ...emptyBucket, ...s3 }
  const configured = (Object.keys(emptyBucket) as (keyof S3Settings)[]).some(
    (key) => first[key] !== emptyBucket[key],
  )
  const buckets = configured ? [first, ...additionalBuckets] : additionalBuckets
  return { localMaxBytes, preference, recycleBytes, revision, buckets }
}

function publicBucket(value: S3Settings) {
  return {
    ...value,
    accessKeyId: '',
    secretAccessKey: '',
    hasCredentials: Boolean(value.accessKeyId && value.secretAccessKey),
  }
}
export function publicStorageSettings(value: StorageSettings) {
  const { buckets, ...settings } = value
  return {
    settings: { ...settings, s3: publicBucket(buckets[0] ?? emptyBucket) },
    buckets: buckets.map(publicBucket),
  }
}

function mergeBucket(value: z.infer<typeof legacy>['s3'], previous: StorageSettings, single = false) {
  // Match the physical destination, never the row index. A legacy single-bucket
  // client may still rename its bucket on the same service with blank credentials.
  const first = previous.buckets[0]
  const saved =
    previous.buckets.find((b) => bucketKey(b) === bucketKey(value)) ??
    (single && first && endpoint(first.endpoint) === endpoint(value.endpoint) ? first : undefined)
  const bucket = {
    ...emptyBucket,
    ...saved,
    ...value,
    accessKeyId: value.accessKeyId ? encryptStorageSecret(value.accessKeyId) : (saved?.accessKeyId ?? ''),
    secretAccessKey: value.secretAccessKey
      ? encryptStorageSecret(value.secretAccessKey)
      : (saved?.secretAccessKey ?? ''),
  }
  if (bucket.accessMode === 'public' && !bucket.publicBaseUrl)
    throw storageError('使用自定义域名公开访问时，请填写公开访问地址', 400)
  return bucket
}

export function probeBucket(value: z.infer<typeof storageTestSchema>, previous: StorageSettings) {
  return 'bucket' in value ? mergeBucket(value.bucket, previous) : mergeBucket(value.s3, previous, true)
}

export function mergeStorageSettings(
  value: z.infer<typeof storageSchema>,
  previous: StorageSettings,
): StorageSettings {
  if (value.buckets && value.revision !== undefined && value.revision !== previous.revision)
    throw storageError('存储设置已被其他管理员修改，请刷新页面后重试', 409)
  const buckets = value.buckets
    ? value.buckets.map((b) => mergeBucket(b, previous))
    : [mergeBucket(value.s3, previous, true), ...previous.buckets.slice(1)]
  const seen = new Set<string>()
  for (const [index, bucket] of buckets.entries()) {
    const name = bucket.label || bucket.bucket || `第 ${index + 1} 个存储桶`
    if (value.buckets && (!bucket.endpoint || !bucket.bucket))
      throw storageError(`${name}：请填写端点和存储桶名称`, 400)
    if (
      bucket.enabled &&
      (!bucket.endpoint ||
        !bucket.bucket ||
        !bucket.accessKeyId ||
        !bucket.secretAccessKey ||
        !bucket.capacityBytes)
    )
      throw storageError(`${name}：启用对象存储需要端点、存储桶、凭据和本站容量配额`, 400)
    const key = bucketKey(bucket)
    if (seen.has(key)) throw storageError(`${name}：同一端点和存储桶不能重复添加`, 400)
    seen.add(key)
  }
  if (value.preference === 's3' && !buckets.some((b) => b.enabled))
    throw storageError('请先启用至少一个存储桶，或选择优先使用本地存储', 400)
  const { localMaxBytes, preference, recycleBytes } = value
  return { localMaxBytes, preference, recycleBytes, buckets, revision: randomUUID() }
}

export async function locationIds(db: PoolClient | typeof pool = pool) {
  const result = await db.query<Identity & { id: string }>(
    "SELECT id, config->>'endpoint' AS endpoint, config->>'bucket' AS bucket FROM storage_locations",
  )
  const ids = new Map<string, string[]>()
  for (const row of result.rows) {
    const key = bucketKey(row)
    const list = ids.get(key) ?? []
    list.push(row.id)
    ids.set(key, list)
  }
  return ids
}

export async function persistStorageSettings(client: PoolClient, settings: StorageSettings, actor: string) {
  const { buckets, ...policy } = settings
  const [s3 = emptyBucket, ...additionalBuckets] = buckets
  const locations = await locationIds(client)
  for (const bucket of buckets) {
    const ids = locations.get(bucketKey(bucket))
    if (ids && bucket.accessKeyId && bucket.secretAccessKey)
      await client.query('UPDATE storage_locations SET config=$1 WHERE id=ANY($2::bigint[])', [bucket, ids])
  }
  // Retain the original single-bucket representation for existing installations.
  await saveSettings({ media_storage: { ...policy, s3, additionalBuckets } }, client)
  const summary = buckets.map((b) => ({
    bucket: b.label || b.bucket,
    objectStorageEnabled: b.enabled,
    objectAccessMode: b.accessMode,
    publicBaseUrl: b.publicBaseUrl,
    capacityBytes: b.capacityBytes,
  }))
  await client.query(
    `INSERT INTO audit_events(actor_uid,action_key,target_type,details)
      VALUES($1,'media.storage_settings','settings',$2)`,
    [
      actor,
      JSON.stringify({
        preference: policy.preference,
        localMaxBytes: policy.localMaxBytes,
        recycleBytes: policy.recycleBytes,
        ...(summary.length === 1 ? summary[0] : { buckets: summary }),
      }),
    ],
  )
}
