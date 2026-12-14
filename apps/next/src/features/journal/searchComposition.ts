export function createSearchComposition(
  pause: () => void,
  schedule: (value: string, resumed: boolean) => void
) {
  let composition: 'started' | 'inferred' | undefined
  function handle(event: Event) {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    if (event.type === 'compositionstart') {
      composition = 'started'
      pause()
      return
    }
    if (event.type === 'input') {
      // An explicit composition may include ordinary input events before it ends.
      if (composition === 'started') return
      if (event instanceof InputEvent && event.isComposing) {
        composition = 'inferred'
        pause()
        return
      }
    } else if (!composition) return
    const resumed = Boolean(composition)
    composition = undefined
    schedule(input.value, resumed)
  }
  return { handle, isComposing: () => Boolean(composition) }
}
