import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { inTransaction, query } from './db.js'

const VIEW_CACHE_TTL_MS = 5 * 60 * 1000
const VIEW_CACHE_MAX_ENTRIES = 50_000
const GUEST_BURST_WINDOW_MS = 10 * 60 * 1000
const GUEST_BURST_MAX_PER_IP = 5
const GUEST_BURST_MAX_ENTRIES = 50_000

const recentViews = new Map<string, number>()
const guestIpBursts = new Map<string, { count: number; resetAt: number }>()

function pruneMap<T>(map: Map<string, T>, maxEntries: number, isExpired: (value: T) => boolean) {
  if (map.size < maxEntries) return
  for (const [k, v] of map) {
    if (isExpired(v) || map.size >= maxEntries) map.delete(k)
    if (map.size < Math.floor(maxEntries * 0.8)) break
  }
}

function normalizeClientIp(raw: string | undefined): string {
  const ip = (raw || 'unknown').trim()
  if (isIP(ip) === 6) {
    // Aggregate IPv6 /64 prefixes to prevent rotating interface identifiers from bypassing view throttling.
    const groups = ip.toLowerCase().split(':')
    return groups.slice(0, 4).join(':') + '::/64'
  }
  return ip
}

function allowAnonymousBurst(postId: string, ip: string): boolean {
  const now = Date.now()
  const key = `${postId}\0${normalizeClientIp(ip)}`
  const current = guestIpBursts.get(key)
  if (current && current.resetAt > now) {
    if (current.count >= GUEST_BURST_MAX_PER_IP) return false
    current.count += 1
    return true
  }
  pruneMap(guestIpBursts, GUEST_BURST_MAX_ENTRIES, (entry) => entry.resetAt <= now)
  guestIpBursts.set(key, { count: 1, resetAt: now + GUEST_BURST_WINDOW_MS })
  return true
}

function hasRecentView(postId: string, viewerKey: string): boolean {
  const key = `${postId}\0${viewerKey}`
  const expiresAt = recentViews.get(key)
  if (!expiresAt) return false
  if (expiresAt <= Date.now()) {
    recentViews.delete(key)
    return false
  }
  return true
}

function markRecentView(postId: string, viewerKey: string) {
  const now = Date.now()
  pruneMap(recentViews, VIEW_CACHE_MAX_ENTRIES, (expiresAt) => expiresAt <= now)
  recentViews.set(`${postId}\0${viewerKey}`, now + VIEW_CACHE_TTL_MS)
}

export async function purgeExpiredPosts() {
  return query('DELETE FROM posts WHERE deleted_at IS NOT NULL AND purge_after <= NOW()')
}

function visitorKey(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
  if (request.headers.authorization) return { key: `user:${request.user.uid}`, isFreshGuest: false }
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('forum-visitor='))
    ?.slice('forum-visitor='.length)
  if (cookie) {
    try {
      const visitor = app.jwt.verify<{ purpose: string; id: string }>(cookie)
      if (visitor.purpose === 'post-view' && typeof visitor.id === 'string')
        return { key: `guest:${visitor.id}`, isFreshGuest: false }
    } catch {
      /* Replace an expired or invalid visitor cookie. */
    }
  }
  const id = randomUUID()
  const token = app.jwt.sign({ purpose: 'post-view', id })
  reply.header(
    'Set-Cookie',
    `forum-visitor=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000${request.protocol === 'https' ? '; Secure' : ''}`,
  )
  return { key: `guest:${id}`, isFreshGuest: true }
}

async function readPostViewCount(postId: string): Promise<number | null> {
  const row = (
    await query<{ view_count: number }>('SELECT view_count FROM posts WHERE id = $1 AND deleted_at IS NULL', [postId])
  ).rows[0]
  return row ? row.view_count : null
}

export async function recordPostView(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  postId: string,
) {
  const { key, isFreshGuest } = visitorKey(app, request, reply)
  if (!isFreshGuest && hasRecentView(postId, key)) {
    return readPostViewCount(postId)
  }
  if (isFreshGuest && !allowAnonymousBurst(postId, request.ip)) {
    return readPostViewCount(postId)
  }
  const count = await inTransaction(async (client) => {
    const inserted = await client.query<{ post_id: string }>(
      `INSERT INTO post_views (post_id, viewer_key)
       SELECT id, $2 FROM posts WHERE id = $1 AND deleted_at IS NULL
       ON CONFLICT DO NOTHING
       RETURNING post_id`,
      [postId, key],
    )
    if (inserted.rowCount) {
      const updated = await client.query<{ view_count: number }>(
        'UPDATE posts SET view_count = view_count + 1 WHERE id = $1 AND deleted_at IS NULL RETURNING view_count',
        [postId],
      )
      return updated.rows[0]?.view_count ?? null
    }
    const existing = await client.query<{ view_count: number }>(
      'SELECT view_count FROM posts WHERE id = $1 AND deleted_at IS NULL',
      [postId],
    )
    return existing.rows[0]?.view_count ?? null
  })
  if (count !== null) markRecentView(postId, key)
  return count
}
