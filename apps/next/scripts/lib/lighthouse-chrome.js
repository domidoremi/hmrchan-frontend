import { existsSync } from 'node:fs'

export async function resolveChromePath() {
  const configuredPath =
    process.env.LIGHTHOUSE_CHROMIUM_PATH ||
    process.env.CHROME_PATH ||
    process.env.CHROME_BIN ||
    process.env.PUPPETEER_EXECUTABLE_PATH
  if (configuredPath) return configuredPath

  try {
    const puppeteer = await import('puppeteer')
    const executablePath = await (puppeteer.executablePath?.() ??
      puppeteer.default?.executablePath?.())
    if (executablePath && existsSync(executablePath)) return executablePath
  } catch {
    // Let chrome-launcher look for a system installation.
  }

  return null
}
