import { contentLimits } from './settings.js'
import { inTransaction } from './db.js'
import { visibleBody } from './lockedContent.js'

export const postFeedColumns = `p.id, p.title, p.body, p.minimum_reader_level, p.is_pinned, p.view_count, p.created_at,
  c.id AS category_id, c.slug AS category_slug, c.name AS category_name, c.accent_color AS category_color,
  u.uid AS author_uid, u.username, u.display_name, u.avatar_url, u.experience, u.level_offset,
  p.reply_count,
  (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id)::int AS like_count`

type SearchPost = {
  id: string
  title: string
  body: Parameters<typeof visibleBody>[0]
  is_pinned: boolean
  reply_count: number
  search_cursor_created_at: string
}

async function scanMatchingPosts(
  readerLevel: number,
  category: string | undefined,
  keyword: string,
  sort: 'latest' | 'popular',
  requestedPage: number,
  pageSize: number,
  maxMatches: number,
  batchSize: number,
) {
  const needle = keyword.toLocaleLowerCase()
  const escaped = keyword.replace(/[\\%_]/g, '\\$&')
  const ids: string[] = []
  const replies = 'p.reply_count'
  const keys = `p.is_pinned, ${sort === 'popular' ? `${replies}, ` : ''}p.created_at, p.id`
  const order = `p.is_pinned DESC, ${sort === 'popular' ? `${replies} DESC, ` : ''}p.created_at DESC, p.id DESC`
  let cursor: SearchPost | undefined

  return inTransaction(async (client) => {
    // All batches must see the same ordering while posts and reply counts change.
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    for (let batch = 0; batch < 20 && ids.length < maxMatches; batch++) {
      const values: unknown[] = [readerLevel, category ?? null, escaped]
      let after = ''
      if (cursor) {
        values.push(cursor.is_pinned)
        if (sort === 'popular') values.push(cursor.reply_count)
        // Preserve PostgreSQL's timestamp precision when seeking past a batch.
        values.push(cursor.search_cursor_created_at, cursor.id)
        after = `AND (${keys}) < ($4::boolean, ${sort === 'popular' ? '$5::bigint, ' : ''}$${values.length - 1}::timestamptz, $${values.length}::uuid)`
      }
      const result = await client.query<SearchPost>(
        `SELECT p.id,p.title,p.body,p.is_pinned,p.reply_count,p.created_at::text AS search_cursor_created_at
       FROM posts p JOIN categories c ON c.id = p.category_id
       WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.minimum_reader_level <= $1
         AND c.minimum_reader_level <= $1
         AND ($2::bigint IS NULL OR c.id = $2)
         AND p.search_text ILIKE '%' || $3 || '%' ESCAPE '\\'
         ${after}
       ORDER BY ${order} LIMIT ${batchSize}`,
        values,
      )
      for (const row of result.rows) {
        // Only retain IDs: the matching set can contain up to 1,000 large bodies.
        if (
          row.title.toLocaleLowerCase().includes(needle) ||
          `${row.title} ${JSON.stringify(visibleBody(row.body))}`.toLocaleLowerCase().includes(needle)
        ) {
          ids.push(row.id)
          if (ids.length === maxMatches) break
        }
      }
      if (result.rows.length < batchSize) break
      cursor = result.rows.at(-1)
    }
    const total = ids.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const start = (page - 1) * pageSize
    const result = await client.query<{ body: SearchPost['body'] }>(
      `SELECT ${postFeedColumns}
       FROM unnest($1::uuid[]) WITH ORDINALITY matched(id,position)
       JOIN posts p ON p.id=matched.id
       JOIN categories c ON c.id=p.category_id JOIN users u ON u.uid=p.author_uid
       ORDER BY matched.position`,
      [ids.slice(start, start + pageSize)],
    )
    const posts = result.rows.map((post) => ({ ...post, body: visibleBody(post.body) }))
    return { posts, page, pageSize, total, totalPages }
  })
}

export async function searchPosts(
  readerLevel: number,
  category: string | undefined,
  keyword: string,
  sort: 'latest' | 'popular',
) {
  return (await scanMatchingPosts(readerLevel, category, keyword, sort, 1, 60, 60, 60)).posts
}

export async function searchPostsPage(
  readerLevel: number,
  category: string | undefined,
  keyword: string,
  sort: 'latest' | 'popular',
  requestedPage: number,
) {
  const { postsPerPage } = await contentLimits()
  return scanMatchingPosts(readerLevel, category, keyword, sort, requestedPage, postsPerPage, 1000, 100)
}
