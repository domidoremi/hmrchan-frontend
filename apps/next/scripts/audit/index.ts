import { pathToFileURL } from 'node:url'

import type { AuditModule, AuditOptions, AuditReport, AuditResult } from './types'
import { colorize, formatDuration } from './utils'
import typeCheckAudit from './type-check'
import lintAudit from './lint'
import buildAudit from './build'
import testAudit from './test'
import securityAudit from './security'
import deadCodeAudit from './dead-code'
import pwaAudit from './pwa'
import buildArtifactAudit from './build-artifact'
import cssAudit from './css'
import i18nAudit from './i18n'
import envConfigAudit from './env-config'
import frontendPatternsAudit from './frontend-patterns'
import authSurfaceAudit from './auth-surface'
import legacyAlignmentAudit from './legacy-alignment'
import frontendContractAudit from './frontend-contract'
import textStyleAudit from './text-style'

// --- Module registry ---
const modules: AuditModule[] = [
  typeCheckAudit,
  lintAudit,
  buildAudit,
  testAudit,
  securityAudit,
  deadCodeAudit,
  pwaAudit,
  buildArtifactAudit,
  cssAudit,
  i18nAudit,
  legacyAlignmentAudit,
  envConfigAudit,
  authSurfaceAudit,
  frontendContractAudit,
  frontendPatternsAudit,
  textStyleAudit,
]

// --- CLI arg parsing ---
export function parseArgs(argv: string[]): { fix: boolean; verbose: boolean; only: string | null } {
  let fix = false
  let verbose = false
  let only: string | null = null

  for (const arg of argv) {
    if (arg === '--') continue
    if (arg === '--fix') fix = true
    else if (arg === '--verbose') verbose = true
    else if (arg.startsWith('--only=')) {
      const requested = arg.slice('--only='.length).trim()
      if (only !== null || !requested) throw new Error('Specify --only=<module> once.')
      only = requested
    } else {
      throw new Error(`Unknown argument "${arg}". Use --only=<module> to run a single audit.`)
    }
  }

  return { fix, verbose, only }
}

export function selectModules(only: string | null): AuditModule[] {
  return only ? modules.filter((m) => m.name.toLowerCase() === only.toLowerCase()) : modules
}

export function buildAuditReport(results: AuditResult[], totalDuration: number): AuditReport {
  return {
    timestamp: new Date().toISOString(),
    results,
    totalIssues: results.reduce((sum, r) => sum + r.issues.length, 0),
    passCount: results.filter((r) => r.status === 'pass').length,
    warnCount: results.filter((r) => r.status === 'warn').length,
    failCount: results.filter((r) => r.status === 'fail').length,
    totalDuration,
  }
}

export async function runAuditModules(
  activeModules: AuditModule[],
  options: AuditOptions,
  verbose: boolean
): Promise<AuditReport> {
  const results: AuditResult[] = []
  const startTime = Date.now()

  for (const mod of activeModules) {
    if (verbose) console.log(colorize(`  → ${mod.name}...`, 'dim'))
    const result = await mod.run(options)
    results.push(result)
  }

  const totalDuration = Date.now() - startTime

  return buildAuditReport(results, totalDuration)
}

// --- Report printer ---
function printReport(report: AuditReport): void {
  console.log('')
  console.log(colorize('═══════════════════════════════════════════════', 'bold'))
  console.log(colorize('  Audit Report', 'bold'))
  console.log(colorize('═══════════════════════════════════════════════', 'bold'))
  console.log('')

  for (const result of report.results) {
    const icon = result.status === 'pass' ? '✓' : result.status === 'warn' ? '⚠' : '✗'
    const line = `  ${icon} ${result.module.padEnd(20)} ${result.status.toUpperCase().padEnd(6)} ${formatDuration(result.duration)}`
    console.log(colorize(line, result.status))

    if (result.issues.length > 0) {
      for (const issue of result.issues) {
        const loc = issue.file ? ` (${issue.file}${issue.line ? `:${issue.line}` : ''})` : ''
        console.log(colorize(`      ${issue.severity}: ${issue.message}${loc}`, 'dim'))
      }
    }
  }

  console.log('')
  console.log(colorize('───────────────────────────────────────────────', 'dim'))
  console.log(
    `  ${colorize(`Pass: ${report.passCount}`, 'pass')}  ${colorize(`Warn: ${report.warnCount}`, 'warn')}  ${colorize(`Fail: ${report.failCount}`, 'fail')}  Issues: ${report.totalIssues}`
  )
  console.log(`  Total duration: ${formatDuration(report.totalDuration)}`)
  console.log('')
}

// --- Main ---
export async function main(): Promise<void> {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }
  const { fix, verbose, only } = args

  const options: AuditOptions = {
    fix,
    verbose,
    projectRoot: process.cwd(),
  }

  const activeModules = selectModules(only)

  if (only && activeModules.length === 0) {
    console.error(`No module found matching "${only}"`)
    console.error(`Available modules: ${modules.map((m) => m.name).join(', ') || '(none)'}`)
    process.exit(1)
  }

  console.log(colorize(`\n  Running ${activeModules.length} audit module(s)...`, 'bold'))
  if (fix) console.log(colorize('  Auto-fix mode enabled', 'dim'))
  console.log('')

  const report = await runAuditModules(activeModules, options, verbose)

  printReport(report)

  if (report.failCount > 0) process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Audit runner failed:', err)
    process.exit(1)
  })
}
