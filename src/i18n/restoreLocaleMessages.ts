import en from './locales/en.json'

type LocaleMessageObject = { [key: string]: string | LocaleMessageObject }
type KeyOrder = readonly [number, readonly number[]]

export function restoreLocaleMessages(
  values: readonly string[],
  keyOrders: readonly KeyOrder[] = [],
  schema: LocaleMessageObject = en
): LocaleMessageObject {
  const orders = new Map(keyOrders)
  let valueIndex = 0
  let objectIndex = 0

  function restore(template: LocaleMessageObject): LocaleMessageObject {
    const index = objectIndex++
    const entries: Array<[string, string | LocaleMessageObject]> = Object.keys(template).map(
      (key) => {
        const message = template[key]!
        return [key, typeof message === 'string' ? values[valueIndex++]! : restore(message)]
      }
    )
    const order = orders.get(index)
    return Object.fromEntries(order ? order.map((position) => entries[position]!) : entries)
  }

  return restore(schema)
}
