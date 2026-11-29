import { cp, mkdir, mkdtemp, readdir, rm, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

async function normalizeModes(directory, root = directory) {
  await chmod(directory, 0o755)
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) {
      await normalizeModes(full, root)
    } else {
      const rel = full.slice(root.length + 1).replaceAll('\\', '/')
      await chmod(full, rel === 'scripts/install.sh' ? 0o755 : 0o644)
    }
  }
}

const staging = await mkdtemp(join(tmpdir(), 'winui-bbs-package-'))
try {
  await chmod(staging, 0o755)
  // An allowlist keeps deployment data, credentials and local fixtures out of releases.
  for (const entry of [
    'package.json',
    'package-lock.json',
    'README.md',
    'README.en.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'licenses',
    'vendor',
    'docs',
    'scripts',
    'apps/api/package.json',
    'apps/api/tsconfig.json',
    'apps/api/.env.example',
    'apps/api/src',
    'apps/api/dist',
    'apps/api/migrations',
    'apps/api/tests',
    'apps/web/package.json',
    'apps/web/src',
    'apps/web/public',
    'apps/web/dist',
    'apps/web/vite.config.ts',
    'apps/web/tsconfig.json',
    'apps/web/tsconfig.app.json',
    'apps/web/tsconfig.node.json',
    'apps/web/index.html',
    'apps/web/icons',
    'apps/web/scripts',
    'apps/web/tests',
  ]) {
    const destination = join(staging, entry)
    await mkdir(dirname(destination), { recursive: true })
    await cp(entry, destination, {
      recursive: true,
      filter: (source) => {
        const parts = source.split(/[\\/]/)
        if (parts.includes('uploads') || parts.includes('node_modules')) return false
        if (parts.includes('docs') && (parts.includes('.vitepress') || parts.includes('public'))) return false
        return true
      },
    })
  }
  await normalizeModes(staging)
  await mkdir('release', { recursive: true })
  const archive = resolve('release/winui-bbs.tar.gz')
  await rm(archive, { force: true })
  const tarArgs = process.platform === 'win32'
    ? ['--mode=u=rwX,go=rX', '-czf', archive, '-C', staging, '.']
    : ['-czf', archive, '-C', staging, '.']
  execFileSync('tar', tarArgs, { stdio: 'inherit' })
  await cp('scripts/install.sh', 'release/install.sh')
} finally {
  await rm(staging, { recursive: true, force: true })
}
