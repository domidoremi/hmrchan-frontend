import { Audit, desktopConfig, Gatherer, type Artifacts, type Config } from 'lighthouse'

const ARTIFACT = 'HmrchanRenderedContent'
export const CONTENT_AUDIT_ID = 'hmrchan-rendered-content'
export type AuditDevice = 'desktop' | 'mobile'

declare module 'lighthouse/types/artifacts.js' {
  interface GathererArtifacts {
    HmrchanRenderedContent: boolean
  }
}

type GatherContext = Parameters<Gatherer['stopInstrumentation']>[0]

class RenderedContentGatherer extends Gatherer {
  override meta: Gatherer['meta'] = { supportedModes: ['navigation'] }
  private ready = false

  constructor(
    private readonly url: string,
    private readonly selector: string
  ) {
    super()
  }

  override async stopInstrumentation({ driver }: GatherContext): Promise<void> {
    // Capture the audited navigation before gatherers such as BFCache can revisit the page.
    this.ready = await driver.executionContext.evaluate(
      (url, selector) =>
        location.href === url &&
        Array.from(document.querySelectorAll(selector)).some((element) => {
          const { width, height } = element.getBoundingClientRect()
          return (
            width > 0 &&
            height > 0 &&
            element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          )
        }),
      { args: [this.url, this.selector], useIsolation: true }
    )
  }

  override getArtifact(): boolean {
    return this.ready
  }
}

class RenderedContentAudit extends Audit {
  static override get meta(): typeof Audit.meta {
    return {
      id: CONTENT_AUDIT_ID,
      title: 'The expected page content rendered',
      failureTitle: 'The expected page content did not render',
      description: 'Checks that the audited page showed its primary content during navigation.',
      requiredArtifacts: [ARTIFACT],
    }
  }

  static override audit(artifacts: Artifacts) {
    return { score: artifacts[ARTIFACT] ? 1 : 0 }
  }
}

export function getContentConfig(url: string, selector: string, device: AuditDevice): Config {
  return {
    ...(device === 'desktop' ? desktopConfig : { extends: 'lighthouse:default' }),
    artifacts: [
      { id: ARTIFACT, gatherer: { instance: new RenderedContentGatherer(url, selector) } },
    ],
    audits: [RenderedContentAudit],
  }
}
