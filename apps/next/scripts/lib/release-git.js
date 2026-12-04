import { execFileSync } from 'node:child_process'

function readGitPaths(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\0')
      .filter(Boolean)
  } catch {
    return []
  }
}

export function resolveChangedGitFiles({ cwd = process.cwd(), diffRange }) {
  const outputs = [
    readGitPaths(['diff', '--relative', '--name-only', '-z', diffRange, '--', '.'], cwd),
    readGitPaths(['diff', '--relative', '--name-only', '-z', '--staged', '--', '.'], cwd),
    readGitPaths(['diff', '--relative', '--name-only', '-z', '--', '.'], cwd),
    readGitPaths(['ls-files', '-z', '--others', '--exclude-standard', '--', '.'], cwd),
  ]

  return [...new Set(outputs.flat())].sort()
}
