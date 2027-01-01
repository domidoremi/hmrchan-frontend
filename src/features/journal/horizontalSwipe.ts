export function createHorizontalSwipe(step: (direction: number) => void) {
  let touch: { identifier: number; x: number; y: number; at: number } | undefined

  function touchCancel() {
    touch = undefined
  }
  function touchStart(event: TouchEvent) {
    touchCancel()
    if (event.defaultPrevented || event.touches.length !== 1 || event.changedTouches.length !== 1)
      return
    const point = event.changedTouches[0]!
    touch = {
      identifier: point.identifier,
      x: point.clientX,
      y: point.clientY,
      at: performance.now(),
    }
  }
  function touchEnd(event: TouchEvent, move = step) {
    const start = touch
    touchCancel()
    if (
      !start ||
      event.defaultPrevented ||
      event.touches.length ||
      event.changedTouches.length !== 1 ||
      performance.now() - start.at > 1200
    )
      return
    const point = event.changedTouches[0]!
    if (point.identifier !== start.identifier) return
    const dx = point.clientX - start.x,
      dy = point.clientY - start.y
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) move(dx < 0 ? 1 : -1)
  }
  return { touchStart, touchEnd, touchCancel }
}
