import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const playerStyles = readFileSync(
  resolve(process.cwd(), 'src/components/ui/video-player/video-player-view.css'),
  'utf8'
)

describe('video control visibility styles', () => {
  let host: HTMLDivElement | undefined
  let style: HTMLStyleElement | undefined

  afterEach(() => {
    host?.remove()
    style?.remove()
  })

  function createIdlePlayer() {
    style = document.createElement('style')
    // JSDOM does not track hover; emulate that pseudo-class without changing specificity.
    style.textContent = playerStyles.replaceAll(':hover', '[data-pointer-hover]')
    document.head.appendChild(style)
    host = document.createElement('div')
    host.className = 'vp is-idle'
    host.tabIndex = 0
    host.dataset['pointerHover'] = ''
    const controls = document.createElement('div')
    controls.className = 'vp__controls'
    const progress = document.createElement('div')
    progress.className = 'vp__progress'
    const button = document.createElement('button')
    button.textContent = 'Pause'
    controls.append(progress, button)
    host.appendChild(controls)
    document.body.appendChild(host)
    return { player: host, controls, progress, button }
  }

  it('hides idle controls beneath a stationary pointer', () => {
    const { controls } = createIdlePlayer()

    const computed = getComputedStyle(controls)
    expect(computed.opacity).toBe('0')
    expect(computed.pointerEvents).toBe('none')
  })

  it('shows controls when pointer activity requests their visible state', () => {
    const { player, controls } = createIdlePlayer()
    player.classList.remove('is-idle')
    controls.classList.add('is-visible')

    expect(getComputedStyle(controls)).toMatchObject({ opacity: '1', pointerEvents: 'auto' })
  })

  it.each(['player', 'button'] as const)(
    'keeps controls visible while keyboard focus remains on the %s',
    (target) => {
      const elements = createIdlePlayer()
      elements[target].focus()

      expect(document.activeElement).toBe(elements[target])
      expect(getComputedStyle(elements.controls)).toMatchObject({
        opacity: '1',
        pointerEvents: 'auto',
      })
    }
  )

  it('reveals the volume slider on keyboard focus and keeps hover independent', () => {
    const { controls, button } = createIdlePlayer()
    const volume = document.createElement('div')
    volume.className = 'vp__volume'
    const track = document.createElement('div')
    track.className = 'vp__volume-track'
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.className = 'vp__slider'
    track.append(slider)
    volume.append(track)
    controls.append(volume)

    expect(getComputedStyle(track)).toMatchObject({ width: '0px', opacity: '0' })
    slider.focus()
    const { width, opacity, outline } = getComputedStyle(track)
    expect(parseFloat(width)).toBeGreaterThan(0)
    expect(opacity).toBe('1')
    expect(outline).toContain('solid')

    button.focus()
    expect(getComputedStyle(track)).toMatchObject({ width: '0px', opacity: '0' })
    volume.dataset['pointerHover'] = ''
    expect(getComputedStyle(track)).toMatchObject({ width, opacity: '1' })
    expect(getComputedStyle(track).outline).not.toContain('solid')
  })

  it('shows a keyboard focus ring on subtitle sliders', () => {
    const { player, button } = createIdlePlayer()
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.className = 'vp__slider vp__slider--panel'
    player.append(slider)

    slider.focus()
    expect(getComputedStyle(slider).outline).toContain('solid')
    button.focus()
    expect(getComputedStyle(slider).outline).not.toContain('solid')
  })

  it('keeps the controls interactive during a progress drag', () => {
    const { controls, progress } = createIdlePlayer()
    progress.classList.add('is-active')

    expect(getComputedStyle(controls)).toMatchObject({ opacity: '1', pointerEvents: 'auto' })
  })
})
