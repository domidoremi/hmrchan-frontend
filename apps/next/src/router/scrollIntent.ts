const scrollKeys = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Spacebar',
])

export function listenForScrollIntent(onIntent: () => void) {
  const onKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !scrollKeys.has(event.key)) return

    const target = event.target
    if (
      target instanceof Element &&
      (target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false" i])'
      ) ||
        (target instanceof HTMLElement && target.isContentEditable) ||
        ((event.key === ' ' || event.key === 'Spacebar') &&
          target.closest('button, [role="button"]')))
    ) {
      return
    }

    onIntent()
  }

  window.addEventListener('wheel', onIntent, { passive: true })
  window.addEventListener('touchmove', onIntent, { passive: true })
  window.addEventListener('keydown', onKeydown)

  return () => {
    window.removeEventListener('wheel', onIntent)
    window.removeEventListener('touchmove', onIntent)
    window.removeEventListener('keydown', onKeydown)
  }
}
