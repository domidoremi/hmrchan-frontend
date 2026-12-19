import { ensureSmoothScrollTriggerBridge } from '@/composables/useSmoothScroll'

type GsapModule = typeof import('gsap')
type ScrollTriggerModule = typeof import('gsap/ScrollTrigger')
export type HomeScrollTriggerInstance = InstanceType<ScrollTriggerModule['ScrollTrigger']>

type HomeProgressTriggerOptions = {
  trigger: HTMLElement
  end: () => string
  scrub: number
  onProgress: (progress: number) => void
}

export function createHomeScrollTriggerRuntime() {
  let gsapModule: GsapModule['default'] | null = null
  let scrollTriggerModule: ScrollTriggerModule['ScrollTrigger'] | null = null
  let scrollTriggerReadyPromise: Promise<boolean> | null = null

  async function ensureScrollTriggerReady(): Promise<boolean> {
    if (typeof window === 'undefined') return false
    if (scrollTriggerModule && gsapModule) return true
    if (!scrollTriggerReadyPromise) {
      scrollTriggerReadyPromise = Promise.all([import('gsap'), import('gsap/ScrollTrigger')])
        .then(async ([gsapImport, scrollTriggerImport]) => {
          gsapModule = gsapImport.default
          scrollTriggerModule = scrollTriggerImport.ScrollTrigger
          gsapModule.registerPlugin(scrollTriggerModule)
          await ensureSmoothScrollTriggerBridge().catch(() => undefined)
          return true
        })
        .catch(() => false)
        .finally(() => {
          scrollTriggerReadyPromise = null
        })
    }
    return scrollTriggerReadyPromise
  }

  function createHomeProgressTrigger({
    trigger,
    end,
    scrub,
    onProgress,
  }: HomeProgressTriggerOptions): HomeScrollTriggerInstance | null {
    return (
      scrollTriggerModule?.create({
        trigger,
        start: 'top top',
        end,
        invalidateOnRefresh: true,
        scrub,
        onUpdate: (self) => onProgress(self.progress),
        onRefresh: (self) => onProgress(self.progress),
      }) ?? null
    )
  }

  return { ensureScrollTriggerReady, createHomeProgressTrigger }
}

export function cleanupHomeScrollTrigger(trigger: HomeScrollTriggerInstance | null) {
  trigger?.animation?.kill()
  trigger?.kill()
}
