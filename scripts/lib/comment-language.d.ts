interface CommentRange {
  start: number
  end: number
}

interface NonEnglishCommentIssue {
  line: number
  rule: 'english-code-comments'
}

export function findNonEnglishCommentRanges(source: string, extension: string): CommentRange[]
export function findNonEnglishCommentIssues(
  source: string,
  extension: string
): NonEnglishCommentIssue[]
