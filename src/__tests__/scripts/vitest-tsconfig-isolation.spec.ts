// @vitest-environment node

import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { transformWithOxc } from 'vite'

const appRoot = fileURLToPath(new URL('../../../', import.meta.url))
const fixturePrefix = 'hmrchan-vitest-tsconfig-'
const fixtures: string[] = []

async function prepareFixture(relativeFile: string) {
  const fixture = await mkdtemp(join(tmpdir(), fixturePrefix))
  fixtures.push(fixture)
  const nestedApp = join(fixture, 'apps/next')
  await mkdir(join(nestedApp, 'functions'), { recursive: true })

  for (const config of [
    'tsconfig.json',
    'tsconfig.app.json',
    'tsconfig.node.json',
    'tsconfig.vitest.json',
  ]) {
    await copyFile(join(appRoot, config), join(fixture, config))
    await copyFile(join(appRoot, config), join(nestedApp, config))
  }
  await copyFile(
    join(appRoot, 'functions/tsconfig.json'),
    join(nestedApp, 'functions/tsconfig.json')
  )

  const preset = join(nestedApp, 'node_modules/@tsconfig/node26')
  await mkdir(preset, { recursive: true })
  for (const file of ['package.json', 'tsconfig.json']) {
    await copyFile(join(appRoot, 'node_modules/@tsconfig/node26', file), join(preset, file))
  }

  const source = await readFile(join(appRoot, relativeFile), 'utf8')
  const filename = join(nestedApp, relativeFile)
  await mkdir(dirname(filename), { recursive: true })
  await copyFile(join(appRoot, relativeFile), filename)
  expect(existsSync(join(fixture, 'node_modules'))).toBe(false)
  expect(existsSync(join(preset, 'tsconfig.json'))).toBe(true)

  return { nestedApp, source, filename }
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    const target = resolve(fixture)
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith(fixturePrefix)) {
      throw new Error(`Refusing to remove a fixture outside the temporary directory: ${target}`)
    }
    await rm(target, { recursive: true, force: true })
  }
})

describe('Vitest configuration isolation', () => {
  it('transforms setup with app dependencies while the parent has no dependencies', async () => {
    const { nestedApp, source, filename } = await prepareFixture('vitest.setup.ts')
    const result = await transformWithOxc(source, filename.replaceAll('\\', '/'), {
      cwd: nestedApp.replaceAll('\\', '/'),
      tsconfig: true,
    })

    expect(result.code).toContain('afterEach')
    expect(result.tsconfigFilePaths?.map((path) => normalize(path))).toEqual([
      normalize(join(nestedApp, 'tsconfig.vitest.json')),
    ])
  })

  it.each([
    ['functions/__tests__/middleware.spec.ts', 'functions/_middleware'],
    ['functions/__tests__/sitemap.spec.ts', 'dynamic sitemap function'],
    ['functions/__tests__/telemetry.spec.ts', 'telemetry Functions'],
    ['functions/api/__tests__/proxy.spec.ts', 'functions/api proxy'],
    ['functions/uploads/__tests__/proxy.spec.ts', 'functions/uploads proxy'],
  ])('transforms %s with the app Vitest config', async (relativeFile, marker) => {
    const { nestedApp, source, filename } = await prepareFixture(relativeFile)
    const result = await transformWithOxc(source, filename.replaceAll('\\', '/'), {
      cwd: nestedApp.replaceAll('\\', '/'),
      tsconfig: true,
    })

    expect(result.code).toContain(marker)
    expect(result.tsconfigFilePaths?.map((path) => normalize(path))).toEqual([
      normalize(join(nestedApp, 'tsconfig.vitest.json')),
    ])
  })

  it.each([
    ['functions/_middleware.ts', 'onRequest'],
    ['functions/sitemap.xml.ts', 'onRequest'],
    ['functions/_shared/telemetry.ts', 'sanitizeTelemetryText'],
    ['functions/api/[[path]].ts', 'onRequest'],
    ['functions/uploads/[[path]].ts', 'onRequest'],
  ])('keeps %s in the production Functions config', async (relativeFile, marker) => {
    const { nestedApp, source, filename } = await prepareFixture(relativeFile)
    const result = await transformWithOxc(source, filename.replaceAll('\\', '/'), {
      cwd: nestedApp.replaceAll('\\', '/'),
      tsconfig: true,
    })

    expect(result.code).toContain(marker)
    expect(result.tsconfigFilePaths?.map((path) => normalize(path))).toEqual([
      normalize(join(nestedApp, 'functions/tsconfig.json')),
    ])
  })
})
