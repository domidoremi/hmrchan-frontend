interface MarkdownSanitizationIssue {
  line: number
  rule:
    | 'windows-absolute-path'
    | 'file-uri'
    | 'public-site-domain'
    | 'public-api-domain'
    | 'admin-domain'
}

export function findMarkdownSanitizationIssues(
  content: string,
  relativePath?: string
): MarkdownSanitizationIssue[]
