interface ResolveChangedGitFilesOptions {
  cwd?: string
  diffRange: string
  requireValidRange?: boolean
}

export function resolveChangedGitFiles(options: ResolveChangedGitFilesOptions): string[]
