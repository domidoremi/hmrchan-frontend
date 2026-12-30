import { mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Result } from 'lighthouse'
import {
  CONTENT_AUDIT_ID,
  type AuditDevice,
  type PerformanceContentObservation,
  type PerformanceFixtureExpectation,
  validatePerformanceNetwork,
} from './lighthouse-content.js'
import type { PerformanceFileInput, PerformanceInputs } from './performance-inputs.js'

export const BASELINE_ROUNDS = 3
export const BASELINE_PAGES = ['home', 'explore', 'search'] as const
export const BASELINE_METRICS = [
  'first-contentful-paint',
  'largest-contentful-paint',
  'total-byte-weight',
]
export type BaselinePage = (typeof BASELINE_PAGES)[number]
export interface BaselineKey {
  round: number
  device: AuditDevice
  page: BaselinePage
}

interface BaselineProfile {
  lighthouse: string
  browserVersion: string
  hostUserAgent: string
  networkUserAgent: string
  configSettings: Result['configSettings']
}

export interface BaselineSample extends BaselineKey {
  fcpMs: number
  lcpMs: number
  transferBytes: number
  requestedUrl: string
  finalDisplayedUrl: string
  fetchTime: string
  network: ReturnType<typeof validatePerformanceNetwork>
}

interface BaselineAttempt extends BaselineKey {
  requestedUrl: string
  startedAt: string
  lhr?: Result
  error?: string
}

export interface PerformanceBaseline {
  schemaVersion: 1
  status: 'running' | 'failed' | 'complete'
  startedAt: string
  finishedAt?: string
  expectedSamples: number
  attribution: unknown
  inputsBefore?: PerformanceInputs
  inputsAfter?: PerformanceInputs
  buildBefore?: PerformanceFileInput[]
  buildAfter?: PerformanceFileInput[]
  inputsStable?: boolean
  profiles: Partial<Record<AuditDevice, BaselineProfile>>
  attempts: BaselineAttempt[]
  samples: BaselineSample[]
  summary?: ReturnType<typeof summarizePerformanceSamples>
  runtime?: unknown
  cleanup?: unknown[]
  errors: string[]
}

export function createPerformanceBaseline(reportDirectory: string, attribution: unknown) {
  const directory = mkdtempSync(join(reportDirectory, 'baseline-'))
  const path = join(directory, 'baseline.json')
  const record: PerformanceBaseline = {
    schemaVersion: 1,
    status: 'running',
    startedAt: new Date().toISOString(),
    expectedSamples: BASELINE_ROUNDS * BASELINE_PAGES.length * 2,
    attribution,
    profiles: {},
    attempts: [],
    samples: [],
    errors: [],
  }
  savePerformanceBaseline(path, record)
  return { path, record }
}

export function savePerformanceBaseline(path: string, record: PerformanceBaseline): void {
  const temporaryPath = `${path}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: 'utf8',
    flush: true,
  })
  renameSync(temporaryPath, path)
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

export function performanceInputsMatch(before: unknown, after: unknown): boolean {
  return canonical(before) === canonical(after)
}

export function acceptPerformanceSample(
  record: PerformanceBaseline,
  key: BaselineKey,
  requestedUrl: string,
  lhr: Result,
  expectation: PerformanceFixtureExpectation
): BaselineSample {
  if (lhr.runtimeError) {
    throw new Error(
      `Lighthouse runtime error ${lhr.runtimeError.code}: ${lhr.runtimeError.message}`
    )
  }
  if (lhr.runWarnings.length) throw new Error(`Baseline warnings: ${lhr.runWarnings.join('; ')}`)
  if (
    lhr.requestedUrl !== requestedUrl ||
    lhr.mainDocumentUrl !== requestedUrl ||
    lhr.finalDisplayedUrl !== requestedUrl
  ) {
    throw new Error(`Baseline requested/document/displayed URL mismatch for ${key.page}`)
  }
  const contentAudit = lhr.audits[CONTENT_AUDIT_ID]
  const observation = (contentAudit?.details as { observation?: PerformanceContentObservation })
    ?.observation
  if (contentAudit?.score !== 1 || !observation?.valid) {
    throw new Error(`Baseline fixture content/media did not validate for ${key.page}`)
  }
  const network = validatePerformanceNetwork(
    (lhr.audits['network-requests']?.details as { items?: unknown })?.items,
    expectation,
    observation,
    requestedUrl
  )
  if (!network.valid) throw new Error(`Baseline network invalid: ${network.failures.join('; ')}`)
  const config = lhr.configSettings
  if (
    config.formFactor !== key.device ||
    config.screenEmulation.mobile !== (key.device === 'mobile')
  ) {
    throw new Error(`Baseline device settings mismatch for ${key.device}`)
  }
  const hostUserAgent = lhr.environment.hostUserAgent
  const networkUserAgent = lhr.environment.networkUserAgent
  const browserVersion = hostUserAgent.match(/Chrome\/([\d.]+)/)?.[1]
  if (!browserVersion || !networkUserAgent || !lhr.fetchTime || !lhr.lighthouseVersion) {
    throw new Error('Baseline browser/version/timing attribution is missing')
  }
  const profile: BaselineProfile = {
    lighthouse: lhr.lighthouseVersion,
    browserVersion,
    hostUserAgent,
    networkUserAgent,
    configSettings: config,
  }
  const previous = record.profiles[key.device]
  if (previous && !performanceInputsMatch(previous, profile)) {
    throw new Error(`Baseline profile changed for ${key.device}`)
  }
  const metric = (id: string) => {
    const value = lhr.audits[id]?.numericValue
    if (value === undefined || !Number.isFinite(value) || value <= 0) {
      throw new Error(`Missing baseline metric ${id} for ${key.page}`)
    }
    return value
  }
  if (record.samples.some((sample) => performanceInputsMatch(key, sampleKey(sample)))) {
    throw new Error(`Duplicate baseline sample ${key.round}/${key.device}/${key.page}`)
  }
  const sample: BaselineSample = {
    ...key,
    fcpMs: metric('first-contentful-paint'),
    lcpMs: metric('largest-contentful-paint'),
    transferBytes: metric('total-byte-weight'),
    requestedUrl,
    finalDisplayedUrl: lhr.finalDisplayedUrl,
    fetchTime: lhr.fetchTime,
    network,
  }
  record.profiles[key.device] = profile
  record.samples.push(sample)
  return sample
}

function sampleKey({ round, device, page }: BaselineKey): BaselineKey {
  return { round, device, page }
}

export function summarizePerformanceSamples(samples: BaselineSample[]) {
  const groups = BASELINE_PAGES.flatMap((page) =>
    (['desktop', 'mobile'] as const).map((device) => {
      const group = samples.filter((sample) => sample.device === device && sample.page === page)
      const rounds = group.map((sample) => sample.round).sort()
      if (rounds.join(',') !== '1,2,3') {
        throw new Error(`Baseline needs exactly rounds 1,2,3 for ${device}/${page}`)
      }
      const stats = (metric: 'fcpMs' | 'lcpMs' | 'transferBytes') => {
        const values = group.map((sample) => sample[metric]).sort((left, right) => left - right)
        return { median: values[1]!, min: values[0]!, max: values[2]! }
      }
      return {
        page,
        device,
        count: group.length,
        fcpMs: stats('fcpMs'),
        lcpMs: stats('lcpMs'),
        transferBytes: stats('transferBytes'),
      }
    })
  )
  if (samples.length !== BASELINE_ROUNDS * BASELINE_PAGES.length * 2) {
    throw new Error('Baseline has unexpected extra samples')
  }
  return groups
}
