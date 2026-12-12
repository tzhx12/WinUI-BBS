# WinUI-BBS Configuration Guide

[Project home](../README.en.md) · [简体中文](configuration.md)

**Version 1.2.0** · GPL-3.0-only

WinUI-BBS is an open-source discussion forum with a Vue 3 frontend, WinUIonWeb controls, a Fastify API and PostgreSQL.

## Local development

1. Install Node.js 22.12 or newer and PostgreSQL 17 or newer.
2. Create a PostgreSQL database named `forum` and a login for the application.
3. Copy `apps/api/.env.example` to `apps/api/.env`, then set `DATABASE_URL` and a private `JWT_SECRET`.
4. Run `npm install`, then `npm run dev` from the repository root.
5. Open the complete private setup URL printed in the API startup log. The public homepage shows a preparation state until setup completes. The entry survives restarts and expires immediately after creating the administrator.

The API listens on `http://127.0.0.1:4000`. The `/api/health` endpoint queries PostgreSQL and returns HTTP 503 when the database is unavailable. A blank `WEB_ORIGIN` is treated as unset. It applies SQL migrations in filename order on startup, records applied files in `schema_migrations`, and stores uploaded media in `apps/api/data/uploads`.

The unique global administrator group has every permission permanently. Its name can change, but its type and permissions cannot; it cannot be created or deleted. UID 1 is a permanent member and cannot be banned or suspended. Global administrators can add members; only UID 1 can remove other global administrators. Existing management groups can be deleted. Global administrators bypass post review and the username-change waiting period.

Category URLs use the slug, for example `/#/category/square`. Posts use `/#/category/square/post/{uuid}`; hidden posts use `/#/post/{uuid}`. Older links redirect to the current canonical URL. Wheel scrolling over overflowing category cards moves through the cards first, then scrolls the page at the boundary.

## Production deployment and performance

After `npm run build`, deploy the complete `apps/web/dist`, including `.br` and `.gz` files, through `FORUM_WEB_ROOT`. The built-in static server selects Brotli, gzip or the original file according to browser support. Hashed `assets` are cached for one year; HTML and files without hashes are revalidated before reuse.

Pages load by route, deferring administration and editor dependencies until their pages are opened. WinUIonWeb uses the pinned `0.2.0-forum.4` archive with direct component imports instead of registering the full library; controls import their internal icons, tooltips and grid definitions locally. The security patch removes dynamic JavaScript evaluation from XAML and preserves Vue-bound strings as data. See [vendor/winuionweb/README.md](../vendor/winuionweb/README.md) for patches and reproducible build instructions.

Password calculations use at most two worker threads while preserving existing bcrypt hashes and costs. A full queue of 64 waiting jobs returns 503 so callers can retry later. Uploads and post attachments stream into the system temporary directory before validation and the storage write lock. Temporary files are removed on success or failure; the service account needs read/write access to that directory.

For a systemd service using `ProtectSystem=strict`, set `PrivateTmp=true` to provide writable private temporary storage for avatars, media, emoji and post/reply attachments. The installer includes this setting. Existing installations with `EROFS` / `mkdtemp /tmp/forum-media-*` errors need the persistent override described in the [release and recovery guide](releases.md#修复旧安装的上传临时目录权限).

### Security for public deployment

Before public deployment, set `NODE_ENV=production`, a unique random `JWT_SECRET` of at least 32 bytes and HTTPS. Setting `FORUM_WEB_ROOT` also enables production secret validation; missing, short or example secrets fail startup. Configure `FORUM_TRUST_PROXY` only with the actual proxy IPs/CIDRs; forwarded headers are untrusted by default. See [Secure deployment](security.en.md) for proxy examples, endpoint rate limits, content and upload protections, and the password-format rollback requirement. Do not expose the Vite development server as a production service.

## Updating an existing deployment

Installations created by the one-command installer support update checks, Releases / Pre-releases channels and automatic updates under **Site settings → System updates**. See [Builds, releases and updates](releases.md) for deployment and recovery details. Source deployments can continue using the manual procedure below.

Back up PostgreSQL, local uploads and deployment configuration before updating; retain the corresponding buckets when using object storage. Preserve the original `MAIL_ENCRYPTION_KEY` and `STORAGE_ENCRYPTION_KEY` so saved credentials remain readable. After updating, run `npm ci`, `npm run check` and `npm run build`, then restart the services. The API applies pending migrations automatically; do not reinitialize the database.

Migration `026_public_post_lists.sql` adds public-feed and author-list indexes. Migration `027_feed_reply_counts.sql` backfills each post's count of undeleted replies, installs its maintenance trigger and adds popular-feed, category and child-reply indexes. Its initial run locks the affected tables while backfilling data and creating indexes; schedule a maintenance window for large databases. Subsequent reply creation, soft deletion, restoration and permanent deletion update the count in the same transaction.

Migration `028_two_factor_and_turnstile.sql` adds TOTP account fields and Turnstile configuration; `029_totp_login_challenges.sql` adds one-time login challenges. Both features start disabled, so existing accounts retain their original sign-in flow.

Media cleanup protects active avatars, existing emoji and site icons. Newly uploaded avatars retain cleanup protection after replacement. Replaced avatars from older installations have no separate identity record and continue to be treated as ordinary library images.

## Home and category images

Use **Content management → Home settings** to edit the home and popular-discussion titles and descriptions, then save. Upload or remove home and popular-discussion backgrounds separately on the same page. Categories and popular discussions each offer a fixed half-screen or three-quarter-screen background that fades to full transparency and remains visible while scrolling. The home page retains its original scrolling hero and 3:1 crop. Equal-sized category cards stay in one horizontal row; use the side arrows or swipe to reveal more. Home and category headers share an open layout without an extra enclosing panel.

Select a saved category under **Category structure** to upload, replace or remove its custom icon and header background, and choose the background display range. Existing categories and popular discussions default to half-screen. Choose a range before uploading: half-screen uses an 8:3 crop and three-quarter-screen uses 16:9. Range changes save immediately and adjust the display of the existing image; upload a replacement to change its composition. The custom icon appears in navigation, cards and the category header; removing it restores the built-in glyph. PNG, JPEG, WebP and GIF are supported, up to 2 MiB for icons and 10 MiB for backgrounds.

`settings.manage` controls home and popular-discussion images and `categories.manage` controls category images. These public assets are stored only in `apps/api/data/site-assets/` and served under `/site-assets/`. They do not enter the image library, consume a personal media quota, use S3 or participate in automatic recycling. Changes apply immediately, and unused files are removed after replacement, removal or category deletion. Include the entire `apps/api/data/` directory in backups and migrations.

## Email verification and passwords

The administration navigation groups pages under **用户与注册** (users and registration), **内容管理** (content), and **站点配置** (site configuration). Parent items expand their subtrees; only a child item navigates to a page. Groups and children are filtered by effective permissions. The pane toggle is on the left of the TitleBar: it expands or collapses the desktop navigation and opens or closes the drawer on narrow screens.

Configure SMTP delivery and optional IMAP connection checks in **站点配置 → 发信设置**. SMTP sends mail; IMAP checks the receiving connection. SMTP supports direct TLS and STARTTLS. Save the configuration before sending a test message. Saved passwords are encrypted and are never returned to the frontend; an empty password field retains the existing secret.

Set `MAIL_ENCRYPTION_KEY` in `apps/api/.env` before saving mail credentials. Generate a 32-byte Base64 key with the command below, store it in that environment variable, and retain the same key when moving or restoring the database:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Mail credentials, the Turnstile secret key and user TOTP secrets are encrypted with AES-256-GCM in the database. Keep the original `MAIL_ENCRYPTION_KEY` for backups and restores. Real mail addresses, hosts and secrets belong in local deployment configuration, never in source files or committed screenshots.

Enable registration email verification in **用户与注册 → 注册管理**. Codes expire after **60 minutes** by default and can be used only once. Five wrong attempts invalidate a code. Registration, password-change and recovery mail share a per-email send interval of at least **60 seconds**.

The sign-in dialog includes password recovery. A recovery link expires after **30 minutes** by default and can be requested **once per day** per email, using the site timezone. Links use the configured site URL, which must be reachable by the recipient. A successful reset invalidates all previous sessions.

Users can change their password from the dashboard after verifying a code sent to their account email. Passwords must have 10–128 characters; successful changes are limited to **once per 60 seconds** by default. The current session receives a new token and other previous sessions become invalid.

Code expiry, mail interval, recovery availability, link expiry, daily request limit and password-change interval are configurable in registration management. Registration verification starts disabled so installations without a mail service retain their existing registration behavior. These changes do not require existing accounts to verify email before signing in.

Users can enable two-factor authentication in **User dashboard → Profile management**. Confirm the current password, scan the QR code with an authenticator app, then enter its six-digit code to bind it. Later sign-ins require both the password and a one-time code. Enabling or disabling it invalidates other sessions. The setup secret is shown only during enrollment; keep `MAIL_ENCRYPTION_KEY` configured and backed up. Back up the account in your authenticator app; resetting the password by email leaves two-factor authentication enabled.

Administrators with `settings.manage` configure Cloudflare Turnstile site and secret keys in **用户与注册 → 注册管理**, and add the site hostname to the widget in Cloudflare. When enabled, challenges protect sign-in, registration, registration-code requests, password-recovery requests, password resets, password-change code requests and password changes. The secret key is encrypted in the database, and leaving its field blank preserves the saved key. Widgets are centered in each form and use the compact size in narrow containers.

## Main features

On phones, the title bar hides the site name and subtitle while keeping the logo, navigation, search, theme and account controls visible. Search requires a nonblank keyword of 1–120 characters. Press Enter to search on mobile; blank submissions do not navigate, blank search URLs show a prompt, and the API rejects blank keywords.

- User IDs start at 1 and are paired with generated UUIDs.
- Users can belong to multiple permission groups. Temporary membership can expire.
- Ordinary and public groups cannot hold management permissions. Management groups retain posting, replying and personal-media access, and must have at least one management permission. These rules apply to group creation, permission edits and type changes, with database constraints protecting the stored configuration. Special and temporary group policies remain configurable.
- Experience comes from sign-in, posting and replies. Administrators can adjust levels, point values and non-overlapping level-title ranges.
- Categories form an editable tree with configurable icons, optional navigation badges and separate reader and author level thresholds.
- Administrators can ban users for 30 minutes to 1095 days, or lift a ban early. Temporarily banned accounts can sign in, browse at the baseline reader level (Lv.1), and view their own profile, posts, folders and images. All writes and administration access are blocked until expiry. Permanent suspension remains a separate state that prevents login.
- Editor.js stores post bodies as JSON, uses Chinese interface text and includes an inline spoiler tool.
- Image uploads, emoji packs and the site icon are managed in the admin interface.
- Registration can be closed, open to everyone, or limited to invitations. Administrators create single-use or reusable codes; level rules grant each eligible user a reward once. Users open **我的邀请码** beside the group information in their dashboard to manage invitation links. The configured site URL is used when copying invitation and image links.
- In **邀请码管理 → 等级奖励**, rules can be enabled, disabled or deleted. Deleting a rule stops future rewards and keeps already issued invitation codes available.
- Users manage their avatar, nickname, login username and password, in that order, under **User dashboard → Profile management**. Clicking the dashboard avatar or the edit icon beside the nickname opens a quick-edit dialog. Usernames must be unique without regard to letter case. A successful username change starts a 180-day waiting period; active members of management groups are exempt. Failed requests and saving the same username do not use the allowance. Nicknames can be edited independently and appear in the title bar, profiles and post bylines. Avatar uploads follow the user's image and storage limits. Avatars are excluded from the personal gallery but remain visible to media administrators. Their storage accounting and deletion protection are unchanged. Changing a login username keeps the nickname, UID and other account data intact.

## Administration pages

Permissions refresh before entering an administration page, every 30 seconds while in administration, and when returning to the browser page. Expired or revoked membership and account bans remove the corresponding navigation and open page. The API checks permission independently on every request.

| Page | Purpose |
| --- | --- |
| Overview | View community activity and recent changes. |
| Users, groups and permissions, levels and experience | Manage accounts, groups, temporary memberships, permissions and experience rewards. |
| Posts, post review, deleted posts | Pin, hide and delete posts, read and decide review submissions, and restore administrator-deleted posts. |
| Review settings | Configure whether new posts require review; see the review precedence rules below. |
| Images and emoji | Manage images, emoji packs, storage and site-icon resources. |
| Announcements and notifications | Send messages to all users, a group or an individual user. |
| Reports | Review and page through post, reply and user reports; requires `posts.manage`. |
| Registration and mail settings | Configure verification, password recovery and account security, send mail through SMTP and check IMAP connections. |
| Audit history | View recent administration actions. |

## Content limits, pagination and local drafts

Administrators with `settings.manage` configure **内容管理 → 发帖与回复设置**. Both the editor and API enforce the limits for new submissions; existing content is retained.

| Setting              | Default | Allowed range |
| -------------------- | ------- | ------------- |
| Post body characters | 20000   | 1–100000      |
| Post normal images   | 15      | 0–50          |
| Reply characters     | 1000    | 1–10000       |
| Reply normal images  | 5       | 0–20          |
| Replies per page     | 20      | 1–100         |
| Posts per page       | 20      | 10–50         |

Home, popular discussions and category feeds use server-side pagination. Previous/next controls and a page-number field appear below the list; Enter also jumps to the entered page. The URL preserves the page and sort order on refresh and back navigation. Changing the sort returns to page 1, and links past the last page show the current last page. The heading count is the total readable posts, not only the current page. Configure posts per page under **Content management → Post and reply settings → Post list**.

`GET /api/posts?page=N` returns `{ posts, page, pageSize, total, totalPages }`. Legacy requests without `page` retain the array response, capped at 60 posts. Lists select page IDs from the index before reading bodies, authors and like counts; pages in the second half scan in reverse while retaining direct page jumps. Popular sorting counts undeleted root and child replies, preserving pin priority and the home feed's followed-unread priority.

Search requests with `q` still return an array of at most 60 posts, even when `page` is supplied. The server checks candidates in batches within one read-only snapshot and stops after finding 60 matches in titles or visible body content. Hidden paragraphs cannot produce matches; searches matching only hidden content may still scan multiple batches.

Visible Unicode characters count toward the body limit, including nested lists and captions; formatting markup does not. Image limits apply only to normal images. Uploaded emoji, remote inline emoji and community emoji share a fixed limit of 1000 per post or individual reply, including child replies. Each insertion counts, including repeated emoji. Replies are paginated by the server, including in recycle-bin details.

Select text to apply italics or use the crossed-eye icon to mark a spoiler. The post editor also shows a lock icon when the author has permission to lock content; replies do not offer content locks. Insert emoji using the button below the editor.

Unsent bodies, titles, categories, copyright selections and selected image blobs stay in the current browser's IndexedDB, isolated by user and reply target. Refreshing or revisiting restores the draft; clearing site data removes it. Images use local previews until the post or reply is submitted. Validation or storage failures roll back files and database records and preserve the draft. Successful submission clears the draft. New attachments are limited to 100 MiB per submission and the user's media allowance.

Publishing from a category page preselects that category instead of the draft's saved category, while restoring the title, body and images. Users can still change the selection. General posting entry points restore the saved category, or select the first allowed category without a draft. Categories above the user's author level cannot be preselected.

Direct library uploads from **我的图片** start disabled. Administrators can enable them in the same settings page. Avatar and emoji-pack uploads keep their dedicated entry points.

## Post copyright statements

Choose **版权声明** below the post editor to preview its badge and statement. The default **不适用** adds no statement. Other choices are CC0, CC BY 4.0, CC BY-SA 4.0, CC BY-NC 4.0, CC BY-NC-SA 4.0, CC BY-ND 4.0, CC BY-NC-ND 4.0 and **版权所有声明** (all rights reserved). CC0 uses the 1.0 Public Domain Dedication; other CC choices use the 4.0 International licenses. Each CC badge and license name links to its official Chinese Commons deed.

The statement appears separately after the post body with the author's name and usage conditions. All rights reserved identifies the author as the copyright holder and requires permission to reproduce or adapt the work. Statements do not count toward body limits or apply to replies. Review details, the author's pending posts and recycle-bin details show the same statement; restoring a post preserves its selection.

`POST /api/posts` accepts `copyrightLicense` in JSON or the multipart `payload`: `none`, `cc0`, `cc-by-4.0`, `cc-by-sa-4.0`, `cc-by-nc-4.0`, `cc-by-nc-sa-4.0`, `cc-by-nd-4.0`, `cc-by-nc-nd-4.0` or `all-rights-reserved`. Omitted values default to `none`. Detail responses include `copyright_license`. Migration `030_post_copyright.sql` sets existing posts to `none`, preserving their bodies and existing licensing status.

## Replies, nested replies and deletion

Select **回复** below a reply to open its nested-reply composer. Replying to a nested reply includes its author's name. Each thread shows five nested replies per page, with previous/next controls and direct page-number navigation; changing a nested page does not change the post's main reply page. Main and nested replies receive monotonic floor numbers such as `第 12 楼` and `第 12 楼-3 层`. Deleted replies hide their floor label, but the number is never reused and existing numbers are never renumbered.

Ordinary users see a delete action only on their own replies and can delete only content they wrote. Users with `posts.manage` can delete any reply. Reply deletion is permanent and does not use the recycle bin. When deleting a main reply that has nested replies, an administrator can keep those replies and show **该回复已被管理员删除**, or permanently delete the entire thread. Administrator deletions notify affected authors and are recorded in the moderation audit log; author deletions do not generate moderator notices or audit events. Removing the last nested reply also removes an otherwise empty deleted-reply placeholder.

## Following and locked content

Choose **关注** beside a post's author or on the right of a public user space's profile card to follow them. **用户后台 → 我的关注** (`/account/following`) lists followed users, links to their public spaces and lets you unfollow. Home keeps pinned posts first, then prioritizes unread posts from followed authors. Opening a post while signed in marks it as read; it returns to the selected order, while later posts from that author remain eligible. Categories, search and popular discussions keep their own ordering.

Public spaces and personal profiles share the same identity fields: UID, UUID, level and total experience, followed by group memberships. Both show follower counts; public spaces retain posts and public favorites below the profile. Following or unfollowing refreshes the count. The personal profile links to the user dashboard.

While composing a post, select text and choose **内容锁定…** from the context menu. Choose one condition for each selection: reply, like or follow the author. Selections can span paragraphs. Select locked text again to change its condition or remove the lock. Drafts preserve the text and condition. Reply editors do not offer content locking.

The **隐藏段落** tri-state checkbox summarizes three independent grants: `posts.hide_content.reply`, `posts.hide_content.like` and `posts.hide_content.follow`. Normal groups receive all three by default. The editor offers only authorized conditions, and the API checks each condition. Authors can read their own content. Other readers unlock a segment through an undeleted reply (including a nested reply), a current like or a current follow of the author. Removing the like, follow or last qualifying reply locks the relevant segment again. Guests must sign in. Click-to-reveal spoiler formatting remains a separate feature.

The API removes protected text, links and attributes from locked responses. Feed previews, search results, public spaces and folder lists always redact these segments; eligible readers open the post detail to read them. Migration `015_follows_and_content_locks.sql` creates follow relationships. Migration `025_granular_content_permissions.sql` expands existing hidden-content grants into three keys without granting access to groups that previously lacked it. Legacy group API inputs using `posts.hide_content` still grant all three; stored and returned permissions use the granular keys. The API applies migrations automatically at startup.

Click a post-body image to zoom, rotate or browse other ordinary images in that body with hevue-img-preview. Main and nested reply images open individually and never join the post gallery. Emoji and deleted-image placeholders are excluded. Enter or Space opens a focused image; Escape closes the preview. User management now displays avatars and combines search with all/normal/banned/suspended filters; expired bans count as normal. Banned public profiles show an Error InfoBar with the expiry date and time. UID 1 cannot be suspended or banned through either the controls or the API.

## Favorites and public user spaces

Open **我的收藏** from the user dashboard to create, rename or delete folders, choose public visibility, move saved posts or remove favorites. Each user can have up to 100 folders with names of 1–64 characters.

Choose **设为默认** in the folder list, or enable the default option while creating or editing a folder. Each user can have one default folder; deleting it clears the selection. When a post is unsaved, the left side of its favorite split button saves to the default folder or opens the folder menu if no default is set. When saved, clicking the left side removes the post from all of your folders. The dropdown manages individual folders or creates a folder. The button uses the accent color when the post is in any folder and returns to its ordinary appearance when all saves are removed. Likes use a toggle button with an accent color while selected; the state persists after refresh.

Avatars on post lists, post bylines and replies open `/users/:uid`. Public spaces show published posts readable by the visitor and public folders. Hidden, deleted, pending and rejected posts are excluded from public spaces and public favorites. Private folders are owner-only. Public folder contents and counts respect the visitor's reader level.

Public user spaces paginate posts using the site's posts-per-page setting. Previous/next controls and a page-number field support navigation, including Enter. The URL retains the page across refreshes and browser history; requests beyond the last page show the current last page.

Personal and public favorite folders use the same posts-per-page setting. `GET /api/favorite-folders/:id?page=N` returns `{ folder, posts, page, pageSize, total, totalPages }`; totals include only published posts readable by the visitor. Requests without `page` keep the complete legacy list. User-space and favorite lists reuse the stored reply count.

`GET /api/users/:uid?page=N` keeps `user`, `posts` and `folders`, and adds `page`, `pageSize`, `total` and `totalPages`. Its `posts` array contains only the requested page. Legacy requests without `page` retain their original response and full post list; new callers should supply `page` to avoid loading every post at once.

## Posts and personal recycle bin

**发帖管理**, **发帖审核** and **删除记录** search titles and author UIDs, UUIDs, nicknames and usernames. Post management and review also combine search with a status filter. Titles and names use case-insensitive literal substring matching; UIDs and UUIDs match exactly. Each page contains up to 25 posts. Previous/next controls and a page-number field support direct navigation, including Enter. A new search or status returns to page 1; requests beyond the last page show the current last page.

These three administration list APIs accept `q` and an optional `page`. Requests with `page` return `{ posts, page, pageSize, total, totalPages }`; older requests without it retain the array response and 200-record limit.

The user dashboard can move an author's own posts into **回收站**. Only that author can list or read recycled posts, including their existing replies; they are hidden from public feeds and admin post management. Restoring a post preserves its original moderation status, likes and replies and does not grant posting experience again.

The default retention is 30 days. Change it under **站点设置 → 回收站**; new deletions use the configured duration and existing expiration times stay fixed. Expired posts become inaccessible immediately. The API removes expired records on startup and every hour while running. Uploaded images remain separately managed in personal media.

The `posts.set_reader_level` group permission controls setting a positive minimum reader level. Management groups receive it initially; ordinary groups do not. Both the compose screen and API enforce this permission.

Post views are counted once per account, or once per anonymous browser identified by the signed `forum-visitor` cookie. Repeated reads and like toggles do not add views. A new browser or cleared visitor cookie represents a new anonymous visitor; signed-in and anonymous identities are separate. Existing historical view totals remain unchanged, with deduplication applied to subsequent visits.

In **发帖管理**, hiding a post removes it from home, popular, search and category lists while retaining access through its URL, subject to reader-level rules. Administrator deletion moves a post into **删除记录**, outside the author's recycle bin. Only users with `posts.manage` can restore it. Administrator-deleted posts have no automatic expiry and retain their original publication or review status.

## Post review and notifications

Enable **审核设置 → 全站发帖审核** to queue new posts for review. Individual categories can also require review in **板块结构**. Existing posts and pending queues keep their state when these settings change.

- Global administrators bypass post review.
- Other users with `posts.require_review` always require review, including when another group grants an exemption.
- `posts.bypass_review` exempts other users from both site and category review requirements.
- Other users require review when either the site or the selected category requires it.
- `posts.review` grants access to **发帖审核**, including reading the body, author, creation time, current groups and submission IP, and approving or rejecting with a reason. The dependent `posts.review.ban` grant additionally permits rejecting and temporarily banning the author. Global administrators retain this grant; other review groups must opt in, including existing groups after upgrade. Historical posts have no recorded submission IP. Rejection and bans create private notifications. Temporarily banned accounts retain read-only access until expiry.

The built-in **站点管理** group starts with `posts.review` and `posts.bypass_review`. New management groups receive the management permissions selected for them. A user with only `posts.manage` cannot publish pending or rejected posts through the post-management API. Pending and rejected posts are visible to their author through their URL and to authorized reviewers in the review interface.

The group-permission migration removes management grants from existing ordinary/public groups, adds the three basic user permissions to management groups, and converts an existing management group with no management permission to a special group while preserving its memberships and capabilities. Removed grants and type conversions are recorded in the management audit log.

Administrators with `settings.manage` use **公告与通知** to send announcements to all current active accounts, an active group's members, or one UID. Recipients use **站内通知** to read announcements, review decisions and **回复我的** messages, mark individual messages or all messages as read, and page reply notifications in groups of 20. A reply notification opens the relevant root or nested reply. **屏蔽管理** blocks a named user's existing and future notifications and supports paged removal. The navigation badge refreshes every 30 seconds. New registrations do not receive earlier announcements.

Posts, replies, nested replies and user profiles expose a report link that requires a signed-in user and a reason. Administrators with `posts.manage` use **举报处理** to page through reports: posts can be hidden, deleted, deleted with an author ban, or dismissed; users can be banned or dismissed; replies can be deleted or dismissed. Existing safeguards prevent banning UID 1, the acting administrator, or the last available group manager.

Post authors can report other people's replies on their own threads. Deleting a reported reply uses the standard moderation flow: a deleted root retains its placeholder when children remain, otherwise the reply is permanently removed. The author receives a moderation notice and both reply deletion and report resolution are audited.

## Uploads and emoji packs

In **图床与表情 → 上传与远端设置**, configure default storage and upload limits. Defaults are 1 GiB per user, 20 MiB per image, 20 personal emoji packs, 150 images per uploaded pack and 3 MiB per emoji image. Group settings can override individual limits; when several active groups specify a limit, the largest configured value applies. Unchecked overrides inherit the site default. The `media.use` permission controls personal image management and uploads; ordinary members receive it by default.

In **图床与表情 → 存储设置**, click **添加存储桶** to add up to 32 S3-compatible buckets across providers. Each has its own endpoint, region, bucket name, prefix, credentials, addressing style, access mode and quota. Test each connection, reorder the buckets with **上移** and **下移**, then save. A bucket is identified by its endpoint and name, not its prefix. The existing single-bucket configuration is recognized automatically.

A local maximum of 0 follows free space on the upload disk. Local-first checks local space before the enabled buckets in list order; object-first checks the buckets before local storage. Each file goes to one destination. If an S3 write fails, another eligible bucket may be tried. A network or permission failure does not trigger eviction or a fallback to local storage.

Credentials are encrypted with `STORAGE_ENCRYPTION_KEY`, falling back to `MAIL_ENCRYPTION_KEY`. Leave the fields blank to keep the credentials for the same destination. Enter new credentials for a new destination. Disabling or removing a bucket stops new writes and automatic recycling there. Old objects still use their recorded location, so keep the original bucket, permissions and encryption key available.

Only this site's uploads and pending deletions count towards each quota. At 95% utilization, active administrators with `media.manage` receive a separate notification for each enabled bucket, or for local storage and its disk when no bucket is enabled. If no destination has room, the oldest eligible images are reclaimed in batches (default 500 MiB). Emoji, avatars and the site icon are protected. Failed submissions roll back the replacements and recycling. Old files are deleted after commit, so the disk needs room to stage the new file. Failed deletions stay queued for retry.

**对象存储图片访问方式** offers three modes. Server proxy remains the default:

- **服务器转发** (server proxy): the website server reads and streams the image, including from private buckets.
- **预签名 URL 直连** (presigned URL): the stable site URL temporarily redirects to an S3 URL valid for 15 minutes. The browser downloads directly from object storage, including private buckets. The S3 API endpoint must be reachable by users. Reopening the stable site URL generates a fresh link after expiry.
- **自定义域名公开访问** (public custom domain): set a public base URL mapped to the current bucket root, such as `https://images.example.com`; a base path is also supported. The actual object key, including the configured object prefix, is appended automatically. Do not repeat that prefix in the base URL. Enable public reads or configure a CDN with your storage provider first; saving these settings does not change bucket permissions.

Both direct modes return a temporary redirect with `Cache-Control: no-store`; image bytes bypass the website server. Posts and avatars retain stable `/uploads/<filename>` URLs. Saving a mode updates existing files at the same endpoint and bucket. Files at previously configured endpoints or buckets keep their recorded access settings. Local files and community images under `site-assets` are unaffected. Use HTTPS endpoints and public URLs for HTTPS websites. The existing connection test still checks S3 API upload, read and delete permissions; verify the public domain or CDN by opening an actual image.

**我的图片** manages a user's uploads, personal emoji packs and downloaded remote packs. Private packs appear only in their owner's editor picker. Deleting an owned image replaces its existing post and reply references with the Akari placeholder at `apps/web/public/deleted-image.png`; other images and captions remain intact. This also applies when deleting an uploaded personal emoji pack. Active avatars and the site icon remain protected.

In **我的图片 → 我的表情包**, preview packs and use **上移 / 下移** to save their personal order. The editor picker uses PipsPager. For packs with more than 20 images, wheel scrolling moves within the pack first; continuing in the same direction beyond the top or bottom switches groups after a longer scroll. Momentum is suppressed after switching. Hovering or focusing an emoji shows its name.

Remote emoji are inserted at the caret, inline with text, at twice the current font size (about 30px in normal body text). Consecutive emoji support individual Backspace/Delete, undo and draft restoration. Uploaded emoji retain their 80px block display. Inline emoji count toward the separate fixed limit of 1000 emoji per body, and the server validates their cached image identity. Migration 014 identifies existing remote emoji blocks so the renderer can append them to the preceding paragraph; uploaded emoji retain their existing display.

Remote downloads are disabled initially. Enable them and configure the source page and compatible [Bmoji](https://github.com/SomeOvO/Bmoji) API endpoint. Search, previews and static/GIF imports are supported. Downloads are cached once per API source, pack and version and do not consume personal storage. Remote pack sizes are controlled by the source server and are exempt from the 150-image upload limit. **用户下载的远端表情包计入个人组数限额** starts enabled. Disable it to count only uploaded packs. Re-enabling it keeps existing packs; users over the limit must remove packs before adding more. Removing a collected pack preserves shared cached files and existing post images.

Remote emoji stream into temporary files before committing the shared cache, so regular uploads can continue during downloads. Each API process prepares at most two packs at once, with three image downloads per pack and the existing 3 MiB limit per image. The process accepts at most 34 import requests, including queued requests; additional imports return 503. Pack quotas are checked again at commit, and failures roll back files and subscriptions.

Administrators can select an existing shared pack in **图床与表情** or download one as the community pack in **上传与远端设置**. Only one community pack is active. It is pinned first, excluded from personal pack quotas, and cannot be reordered or removed by users. An unset or empty community pack is hidden. Users with `posts.create` or `replies.create` may use it in the corresponding editor without `media.use`. Migration preserves the first populated shared pack and leaves the initial empty placeholder hidden.

Image management searches filenames, descriptions and pack names, combines search with collection and pack filters, and defaults to 50 images per page. `GET /api/admin/media/search` accepts `q`, `collection`, `packId`, `page` and `pageSize`. The original media list endpoints retain their array response.

**我的图片 → 个人上传** displays 50 images per page, with previous/next, direct page navigation, Enter and URL page restoration. `GET /api/me/media?page=N` returns `{ items, page, pageSize, total, totalPages }`, restricted to the user's non-avatar resources; `collection` can narrow the results. `GET /api/admin/media?page=N` uses the same pagination structure while retaining access to all resources. Both endpoints preserve their complete legacy arrays when `page` is omitted. Migration `032_personal_list_indexes.sql` adds ordering indexes for favorites and personal images and runs automatically at startup.

## About and open-source credits

Open **关于** from the bottom of the navigation pane, above **外观设置** or **管理后台**. The page introduces WinUI-BBS, displays version 1.2.0 and provides links to its open-source dependencies. It is available to visitors and signed-in users.

The project version comes from the root `package.json`. Site administrators can configure their own community name independently.

## Frontend

The application uses WinUIonWeb's `TitleBar` and responsive `NavigationView` as its shell. Its `Frame` runs entrance transitions between sections and a drill-in transition when opening posts. Forms, dialogs, menus, lists, the category tree and progress indicators use the library's controls and theme resources. Light and dark themes are available from the title bar.

The hash routes support direct links to posts, categories and each administration page. The admin navigation shows the sections granted by the current user's groups. Editor.js handles rich text, inline spoilers, uploaded images and separate emoji blocks.

Expanded navigation groups stay open when selecting a child. Permission and unread-count refreshes preserve manually expanded or collapsed groups while removing any items the user can no longer access.

Popular discussions show posts directly, without category cards or a publish button above the list. The community home and category pages retain their category and posting entry points.

Windows uses its system Segoe Fluent Icons. Other platforms load local Fluent UI System Icons before the page mounts, covering application and control icons without a font installation. New icons need paired mappings, checked by `npm run check`; see the [icon compatibility guide (Chinese)](icon-compatibility.md).

`npm run check` checks both workspaces; `npm run build` builds the API and frontend. Run `npm run format -w apps/web` to format the frontend. An isolated frontend test instance can point its Vite proxy at a separate API using `FORUM_API_URL`.

Run `npm run test:integration -w apps/api` to verify registration, invitations, media ownership and quotas, shared remote caching, category settings, timed bans, review permissions, notifications, deleted-image placeholders and recycle-bin isolation against PostgreSQL. The tests use the configured database, create temporary schemas and remove them after the run; the database role needs permission to create schemas.

WinUI-BBS and WinUIonWeb are GPL-3.0-only. Editor.js is Apache-2.0. License texts and third-party notices are collected in `LICENSE`, `THIRD_PARTY_NOTICES.md` and `licenses/`.
