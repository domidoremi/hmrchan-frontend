interface SnapshotExternalLink {
  platform: 'tiktok' | 'youtube'
  url: string
  platform_post_id?: string
  target_post_id?: string
}

export function normalizeSnapshotExternalLinks(
  value: unknown,
  currentPostId: unknown
): SnapshotExternalLink[]
