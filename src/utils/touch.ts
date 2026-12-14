export function findChangedTouch(event: TouchEvent, identifier: number | null) {
  const touches = event.changedTouches
  for (let index = 0; index < touches.length; index++) {
    const touch = touches[index]
    if (touch?.identifier === identifier) return touch
  }
  return undefined
}
