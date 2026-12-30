import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizePath, parseSync, type Plugin } from 'vite'

interface CompactLocaleMessages {
  values: string[]
  keyOrders: Array<[number, number[]]>
}

function isMessageObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function compactLocaleMessages(
  schema: unknown,
  messages: unknown
): CompactLocaleMessages | null {
  if (!isMessageObject(schema) || !isMessageObject(messages)) return null

  const result: CompactLocaleMessages = { values: [], keyOrders: [] }
  let objectIndex = 0

  function visit(template: unknown, translated: unknown): boolean {
    if (typeof template === 'string') {
      if (typeof translated !== 'string') return false
      result.values.push(translated)
      return true
    }
    if (!isMessageObject(template) || !isMessageObject(translated)) return false

    const keys = Object.keys(template)
    const translatedKeys = Object.keys(translated)
    if (
      keys.length !== translatedKeys.length ||
      keys.some((key) => !Object.hasOwn(translated, key))
    ) {
      return false
    }

    const index = objectIndex++
    if (keys.some((key, position) => key !== translatedKeys[position])) {
      const positions = new Map(keys.map((key, position) => [key, position]))
      result.keyOrders.push([index, translatedKeys.map((key) => positions.get(key)!)])
    }

    return keys.every((key) => visit(template[key], translated[key]))
  }

  return visit(schema, messages) ? result : null
}

export function compactLocaleMessagesPlugin(): Plugin {
  let localeFiles = new Set<string>()
  let schemaFile = ''
  let restoreModule = ''
  let namedExports = true

  return {
    name: 'vite-plugin-compact-locale-messages',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      const directory = resolve(config.root, 'src/i18n/locales')
      schemaFile = resolve(directory, 'en.json')
      restoreModule = normalizePath(resolve(config.root, 'src/i18n/restoreLocaleMessages.ts'))
      localeFiles = new Set(
        ['zh-CN', 'zh-TW', 'ja'].map((locale) =>
          normalizePath(resolve(directory, locale + '.json'))
        )
      )
      namedExports = config.json.namedExports !== false
    },
    transform(code, id) {
      if (!localeFiles.has(normalizePath(id))) return null

      // Run after Vite's JSON transform without changing the manifest's source module IDs.
      const schema: unknown = JSON.parse(readFileSync(schemaFile, 'utf8'))
      const messages: unknown = JSON.parse(readFileSync(id, 'utf8'))
      const compact = compactLocaleMessages(schema, messages)
      if (!compact || !isMessageObject(messages)) return null
      this.addWatchFile(schemaFile)

      const lines = [
        'import { restoreLocaleMessages as __restoreLocaleMessages } from ' +
          JSON.stringify(restoreModule) +
          ';',
        'const __localeMessages = __restoreLocaleMessages(' +
          JSON.stringify(compact.values) +
          ',' +
          JSON.stringify(compact.keyOrders) +
          ');',
        'export default __localeMessages;',
      ]
      if (namedExports) {
        const exportedNames = new Set<string>()
        for (const statement of parseSync(id + '.js', code).program.body) {
          if (statement.type !== 'ExportNamedDeclaration') continue
          if (statement.declaration?.type === 'VariableDeclaration') {
            for (const declaration of statement.declaration.declarations) {
              if (declaration.id.type === 'Identifier') exportedNames.add(declaration.id.name)
            }
          }
          for (const specifier of statement.specifiers) {
            const exported = specifier.exported
            exportedNames.add(exported.type === 'Identifier' ? exported.name : exported.value)
          }
        }
        Object.keys(messages).forEach((key, index) => {
          if (!exportedNames.has(key)) return
          const localName = '__localeNamed' + index
          lines.push(
            'const ' + localName + ' = __localeMessages[' + JSON.stringify(key) + '];',
            'export { ' + localName + ' as ' + JSON.stringify(key) + ' };'
          )
        })
      }
      return { code: lines.join('\n'), map: null }
    },
  }
}
