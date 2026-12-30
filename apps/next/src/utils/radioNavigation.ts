export function handleRadioGroupKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
    return
  const group = event.currentTarget
  const source = event.target
  if (!(group instanceof HTMLElement) || !(source instanceof HTMLElement)) return
  const current = source.closest<HTMLButtonElement>('button[role="radio"]')
  const radios = Array.from(
    group.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
  ).filter((radio) => !radio.disabled && radio.getAttribute('aria-disabled') !== 'true')
  const index = current ? radios.indexOf(current) : -1
  if (index < 0) return
  const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key)
  const direction = horizontal && getComputedStyle(group).direction === 'rtl' ? -1 : 1
  const delta = (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) * direction
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? radios.length - 1
        : (index + delta + radios.length) % radios.length
  event.preventDefault()
  radios[next]?.focus({ preventScroll: true })
  radios[next]?.click()
}
