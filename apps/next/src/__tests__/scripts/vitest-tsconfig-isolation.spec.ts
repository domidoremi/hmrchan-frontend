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
    const fixture = await mkdtemp(join(tmpdir(), fixturePrefix))
    fixtures.push(fixture)
    const nestedApp = join(fixture, 'apps/next')
    await mkdir(nestedApp, { recursive: true })

    for (const config of [
      'tsconfig.json',
      'tsconfig.app.json',
      'tsconfig.node.json',
      'tsconfig.vitest.json',
    ]) {
      await copyFile(join(appRoot, config), join(fixture, config))
      await copyFile(join(appRoot, config), join(nestedApp, config))
    }

    const preset = join(nestedApp, 'node_modules/@tsconfig/node26')
    await mkdir(preset, { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) {
      await copyFile(join(appRoot, 'node_modules/@tsconfig/node26', file), join(preset, file))
    }

    const source = await readFile(join(appRoot, 'vitest.setup.ts'), 'utf8')
    await copyFile(join(appRoot, 'vitest.setup.ts'), join(nestedApp, 'vitest.setup.ts'))
    expect(existsSync(join(fixture, 'node_modules'))).toBe(false)
    expect(existsSync(join(preset, 'tsconfig.json'))).toBe(true)

    const result = await transformWithOxc(
      source,
      join(nestedApp, 'vitest.setup.ts').replaceAll('\\', '/'),
      { cwd: nestedApp.replaceAll('\\', '/'), tsconfig: true }
    )

    expect(result.code).toContain('afterEach')
    expect(result.tsconfigFilePaths?.map((path) => normalize(path))).toEqual([
      normalize(join(nestedApp, 'tsconfig.vitest.json')),
    ])
  })
})
