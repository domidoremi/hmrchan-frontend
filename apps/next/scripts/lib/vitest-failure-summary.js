import { isAbsolute, relative, sep } from 'node:path'

const MAX_ABSOLUTE_PATH_LENGTH = 4096
const MAX_RELATIVE_PATH_LENGTH = 512
const MAX_FAILED_FILES = 10
const UNSAFE_PATH_SEGMENT = /[^A-Za-z0-9_.@-]/
const TEST_FILE_SUFFIX = /\.(?:spec|test)\.[jt]sx?$/

function getSafeTestFile(name, cwd) {
  if (
    typeof name !== 'string' ||
    name.length > MAX_ABSOLUTE_PATH_LENGTH ||
    !isAbsolute(name) ||
    name.split(/[\\/]/).includes('..')
  ) {
    return null
  }

  const relativePath = relative(cwd, name)
  if (!relativePath || relativePath.length > MAX_RELATIVE_PATH_LENGTH || isAbsolute(relativePath)) {
    return null
  }

  const segments = relativePath.split(sep)
  if (
    !['src', 'functions'].includes(segments[0]) ||
    segments.some(
      (segment) =>
        !segment || segment === '.' || segment === '..' || UNSAFE_PATH_SEGMENT.test(segment)
    ) ||
    !TEST_FILE_SUFFIX.test(segments.at(-1))
  ) {
    return null
  }

  return segments.join('/')
}

export function buildVitestFailureSummary(report, cwd = process.cwd()) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.testResults)) {
    return null
  }

  const fileStatuses = new Map()
  for (const result of report.testResults) {
    if (
      !result ||
      typeof result !== 'object' ||
      (result.status !== 'failed' && result.status !== 'passed')
    ) {
      continue
    }

    const file = getSafeTestFile(result.name, cwd)
    if (file) {
      fileStatuses.set(file, result.status === 'failed' || fileStatuses.get(file) === true)
    }
  }

  const failedFiles = [...fileStatuses]
    .filter(([, failed]) => failed)
    .map(([file]) => file)
    .sort()
  if (failedFiles.length === 0) return null

  return {
    failedFileCount: failedFiles.length,
    totalFileCount: fileStatuses.size,
    failedFiles: failedFiles.slice(0, MAX_FAILED_FILES),
  }
}
