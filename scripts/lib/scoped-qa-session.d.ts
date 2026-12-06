import type { Page } from 'puppeteer'

interface ScopedQaVisitorRecord {
  ip: string
  fingerprint: string
  canonical?: string | null | undefined
}

type ScopedQaCacheCommand =
  | ['SET', `visitor:${string}:${string}`, 'basic', 'EX', '600']
  | ['SET', `turnstile:trust:${string}`, '1', 'EX', '600']

export function paceScopedQaNavigation(env: NodeJS.ProcessEnv): Promise<void>
export function configureScopedQaPage(
  page: Pick<Page, 'evaluateOnNewDocument'>,
  env: NodeJS.ProcessEnv,
  baseUrl: string | URL
): Promise<void>
export function validateScopedQaSettings(
  env: NodeJS.ProcessEnv,
  baseUrl: string | URL
): false | string
export function buildScopedQaCacheCommands(
  record: ScopedQaVisitorRecord,
  fingerprint: string,
  headers: Readonly<Record<string, string | undefined>>
): ScopedQaCacheCommand[]
export function prepareScopedQaSession(
  page: Pick<Page, 'evaluateOnNewDocument' | 'goto' | 'waitForResponse' | 'evaluate'>,
  env: NodeJS.ProcessEnv,
  baseUrl: string | URL
): Promise<boolean>
