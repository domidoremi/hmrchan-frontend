import DOMPurify from 'dompurify'

let domPurifyHooksConfigured = false

function configureDomPurifyHooks(): void {
  if (domPurifyHooksConfigured) return

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof Element)) return

    if (node.hasAttribute('href')) {
      const href = node.getAttribute('href') ?? ''
      const loweredHref = href.trim().toLowerCase()
      if (loweredHref.startsWith('javascript:')) {
        node.removeAttribute('href')
      } else if (/^https?:\/\//i.test(href)) {
        node.setAttribute('rel', 'noopener noreferrer nofollow')
      }
    }

    if (node.hasAttribute('src')) {
      const src = node.getAttribute('src') ?? ''
      if (src.trim().toLowerCase().startsWith('javascript:')) {
        node.removeAttribute('src')
      }
    }
  })

  domPurifyHooksConfigured = true
}

export function sanitizeHtml(html: string): string {
  if (!html || typeof html !== 'string') return ''
  configureDomPurifyHooks()
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'b',
      'i',
      'em',
      'strong',
      'a',
      'p',
      'br',
      'ul',
      'ol',
      'li',
      'blockquote',
      'code',
      'pre',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'span',
      'div',
      'img',
      'figure',
      'figcaption',
      'hr',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'sup',
      'sub',
      'del',
      'ins',
    ],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'width', 'height', 'rel'],
    ALLOW_DATA_ATTR: false,
  })
}
