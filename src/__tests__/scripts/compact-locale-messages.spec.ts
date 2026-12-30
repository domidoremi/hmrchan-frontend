// @vitest-environment node

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { build, normalizePath, resolveConfig, type Manifest, type Plugin } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compactLocaleMessages,
  compactLocaleMessagesPlugin,
} from '../../../build/vite/plugins/compactLocaleMessages'
import { restoreLocaleMessages } from '../../i18n/restoreLocaleMessages'
import en from '../../i18n/locales/en.json'
import ja from '../../i18n/locales/ja.json'
import zhCN from '../../i18n/locales/zh-CN.json'
import zhTW from '../../i18n/locales/zh-TW.json'

const fixturePrefix = 'hmrchan-compact-locales-'
const fixtures: string[] = []
const sampleSchema = {
  auth: { title: 'Title', nested: { first: 'First', second: 'Second' }, empty: {} },
  common: { queued: '{count} queued', linked: '@:auth.title' },
  default: 'Default property',
  class: 'Reserved export name',
  $value: 'Value',
  中文: 'Unicode export name',
  __localeMessages: 'Internal-name collision',
}
const sampleLocale = {
  中文: '中文名稱',
  common: { linked: '@:auth.title', queued: 'No items | One item | {count} items' },
  auth: { empty: {}, nested: { second: '二\n"quoted"', first: '一😀\u2028' }, title: '標題' },
  __localeMessages: '原有內容',
  class: '予約語',
  $value: '',
  default: 'default is still a message key',
}

function pack(schema: unknown, messages: unknown) {
  const compact = compactLocaleMessages(schema, messages)
  if (!compact) throw new Error('The fixture must have a compatible message schema')
  return compact
}

function createFixture(messages: unknown = sampleLocale) {
  const root = mkdtempSync(join(tmpdir(), fixturePrefix))
  fixtures.push(root)
  const localeDirectory = join(root, 'src/i18n/locales')
  mkdirSync(localeDirectory, { recursive: true })
  writeFileSync(join(localeDirectory, 'en.json'), JSON.stringify(sampleSchema), 'utf8')
  writeFileSync(join(localeDirectory, 'ja.json'), JSON.stringify(messages), 'utf8')
  writeFileSync(
    join(root, 'src/i18n/restoreLocaleMessages.ts'),
    readFileSync(new URL('../../i18n/restoreLocaleMessages.ts', import.meta.url), 'utf8'),
    'utf8'
  )
  writeFileSync(
    join(root, 'entry.js'),
    'globalThis.loadLocale = () => import("./src/i18n/locales/ja.json")',
    'utf8'
  )
  return realpathSync(root)
}

function transformModule(plugin: Plugin, id: string): unknown {
  const hook = plugin.transform
  if (typeof hook !== 'function') throw new Error('Expected a transform hook')
  return Reflect.apply(hook, { addWatchFile() {} }, ['export default {}', normalizePath(id)])
}

async function buildLocaleModule(root: string, plugins: Plugin[]) {
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'silent',
    plugins,
    build: {
      write: false,
      manifest: true,
      minify: false,
      rollupOptions: { input: join(root, 'entry.js') },
    },
  })
  if (Array.isArray(result) || !('output' in result)) {
    throw new Error('Expected one in-memory bundle')
  }
  const localeChunk = result.output.find(
    (item) =>
      item.type === 'chunk' &&
      item.facadeModuleId === normalizePath(join(root, 'src/i18n/locales/ja.json'))
  )
  if (!localeChunk || localeChunk.type !== 'chunk') throw new Error('Missing locale chunk')
  expect(localeChunk.imports).toEqual([])
  const manifestAsset = result.output.find(
    (item) => item.type === 'asset' && item.fileName === '.vite/manifest.json'
  )
  if (!manifestAsset || manifestAsset.type !== 'asset') throw new Error('Missing manifest')
  const manifest = JSON.parse(String(manifestAsset.source)) as Manifest
  const moduleUrl =
    'data:text/javascript;base64,' + Buffer.from(localeChunk.code).toString('base64')
  const namespace = await import(/* @vite-ignore */ moduleUrl)
  return { namespace, manifest }
}

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    const target = realpathSync(fixture)
    if (dirname(target) !== realpathSync(tmpdir()) || !basename(target).startsWith(fixturePrefix)) {
      throw new Error('Refusing to remove a fixture outside its temporary directory')
    }
    rmSync(target, { recursive: true, force: true })
  }
})

describe('compact locale messages', () => {
  it.each([
    ['en', en],
    ['zh-CN', zhCN],
    ['zh-TW', zhTW],
    ['ja', ja],
  ])('preserves every %s message and its exact object key order', (_locale, messages) => {
    const compact = pack(en, messages)
    expect(JSON.stringify(restoreLocaleMessages(compact.values, compact.keyOrders))).toBe(
      JSON.stringify(messages)
    )
  })

  it('restores nested permutations, empty objects, and unmodified message syntax', () => {
    const compact = pack(sampleSchema, sampleLocale)
    expect(compact.keyOrders.length).toBeGreaterThan(1)
    expect(
      JSON.stringify(restoreLocaleMessages(compact.values, compact.keyOrders, sampleSchema))
    ).toBe(JSON.stringify(sampleLocale))
  })

  it.each([
    ['missing key', { section: {} }],
    ['extra key', { section: { title: '翻譯', extra: '額外' } }],
    ['number leaf', { section: { title: 1 } }],
    ['null leaf', { section: { title: null } }],
    ['array leaf', { section: { title: ['翻譯'] } }],
    ['object leaf', { section: { title: { nested: '翻譯' } } }],
    ['string instead of object', { section: '翻譯' }],
    ['null root', null],
    ['array root', []],
  ])('does not compact a locale with a %s', (_reason, messages) => {
    expect(compactLocaleMessages({ section: { title: 'Title' } }, messages)).toBeNull()
  })

  it('does not compact a schema containing a non-string message', () => {
    expect(compactLocaleMessages({ value: 1 }, { value: 1 })).toBeNull()
  })

  it('only transforms exact non-English locale paths during builds', async () => {
    const root = createFixture()
    const plugin = compactLocaleMessagesPlugin()
    await resolveConfig({ configFile: false, root, logLevel: 'silent', plugins: [plugin] }, 'build')
    expect(plugin.apply).toBe('build')
    expect(plugin.enforce).toBe('post')
    for (const file of [
      'src/i18n/locales/en.json',
      'src/i18n/locales/fr.json',
      'src/other/ja.json',
      'src/i18n/locales/ja.json?raw',
      'src/i18n/locales/ja.json?import',
      'src/i18n/locales/ja.json#fragment',
    ]) {
      expect(transformModule(plugin, join(root, file))).toBeNull()
    }
    const transformed = transformModule(plugin, join(root, 'src/i18n/locales/ja.json'))
    expect(transformed).toEqual(
      expect.objectContaining({ code: expect.stringContaining('__restoreLocaleMessages') })
    )
  })

  it('keeps Vite original JSON output when a locale schema differs', async () => {
    const root = createFixture({ auth: 'A different schema' })
    const plugin = compactLocaleMessagesPlugin()
    await resolveConfig({ configFile: false, root, logLevel: 'silent', plugins: [plugin] }, 'build')
    expect(transformModule(plugin, join(root, 'src/i18n/locales/ja.json'))).toBeNull()
  })

  it('respects disabled JSON named exports', async () => {
    const root = createFixture()
    const plugin = compactLocaleMessagesPlugin()
    await resolveConfig(
      {
        configFile: false,
        root,
        logLevel: 'silent',
        plugins: [plugin],
        json: { namedExports: false },
      },
      'build'
    )
    const transformed = transformModule(plugin, join(root, 'src/i18n/locales/ja.json'))
    expect(transformed).toEqual(
      expect.objectContaining({ code: expect.not.stringContaining('__localeNamed') })
    )
  })

  it('preserves Vite default/named JSON exports and the original manifest source path', async () => {
    const root = createFixture()
    const baseline = await buildLocaleModule(root, [])
    const compacted = await buildLocaleModule(root, [compactLocaleMessagesPlugin()])
    expect(Object.keys(compacted.namespace).sort()).toEqual(Object.keys(baseline.namespace).sort())
    for (const key of Object.keys(baseline.namespace)) {
      expect(JSON.stringify(compacted.namespace[key])).toBe(JSON.stringify(baseline.namespace[key]))
    }
    expect(JSON.stringify(compacted.namespace.default)).toBe(JSON.stringify(sampleLocale))
    expect(compacted.namespace.auth).toBe(compacted.namespace.default.auth)
    expect(compacted.manifest['src/i18n/locales/ja.json']?.src).toBe('src/i18n/locales/ja.json')
  })
})
