interface ResolveChangedGitFilesOptions {
  cwd?: string
  diffRange: string
}

export function resolveChangedGitFiles(options: ResolveChangedGitFilesOptions): string[]
