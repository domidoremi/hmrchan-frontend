import { execFileSync } from 'node:child_process'

function readGitPaths(args, cwd, fallback = []) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\0')
      .filter(Boolean)
  } catch {
    return fallback
  }
}

export function resolveChangedGitFiles({
  cwd = process.cwd(),
  diffRange,
  requireValidRange = false,
}) {
  const committed = readGitPaths(
    ['diff', '--relative', '--name-only', '-z', '--end-of-options', diffRange, '--', '.'],
    cwd,
    null
  )
  if (committed === null && requireValidRange) {
    throw new Error(
      `Unable to read Git diff for VALIDATION_GIT_RANGE=${JSON.stringify(diffRange)}. Check that the revisions exist in this repository.`
    )
  }

  const outputs = [
    committed ?? [],
    readGitPaths(['diff', '--relative', '--name-only', '-z', '--staged', '--', '.'], cwd),
    readGitPaths(['diff', '--relative', '--name-only', '-z', '--', '.'], cwd),
    readGitPaths(['ls-files', '-z', '--others', '--exclude-standard', '--', '.'], cwd),
  ]

  return [...new Set(outputs.flat())].sort()
}
