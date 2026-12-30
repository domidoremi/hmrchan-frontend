import { describe, it, expect } from 'vitest'
import { useMasonryColumns } from '../useMasonryColumns'
import type { PostListItem } from '@/api/postService'

function createMockPost(id: number, thumbnailWidth = 300, thumbnailHeight = 400): PostListItem {
  return {
    id: `post-${id}`,
    title: `Test Post ${id}`,
    content: 'Test content',
    author_id: 'author-1',
    author_name: 'Test Author',
    author_username: 'testauthor',
    platform: 'twitter',
    thumbnail_url: `https://example.com/image-${id}.jpg`,
    thumbnail_width: thumbnailWidth,
    thumbnail_height: thumbnailHeight,
    view_count: 100,
    like_count: 10,
    comment_count: 5,
    published_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    media_count: 1,
  }
}

describe('useMasonryColumns', () => {
  describe('initialization', () => {
    it('should initialize with default column count', () => {
      const { columnCount, columns } = useMasonryColumns()

      expect(columnCount.value).toBe(3)
      expect(columns.value.length).toBe(3)
    })

    it('should initialize with custom column count', () => {
      const { columnCount, columns } = useMasonryColumns({ initialColumnCount: 4 })

      expect(columnCount.value).toBe(4)
      expect(columns.value.length).toBe(4)
    })
  })

  describe('distributePosts', () => {
    it.each([
      [0, 400],
      [-300, 400],
      [300, 0],
      [300, -400],
    ])('falls back for invalid thumbnail dimensions %s x %s', (width, height) => {
      const { columns, distributePosts } = useMasonryColumns({ initialColumnCount: 2 })

      distributePosts([createMockPost(1, width, height), createMockPost(2)], 300)

      expect(columns.value.map((column) => column.map((post) => post.id))).toEqual([
        ['post-1'],
        ['post-2'],
      ])
    })

    it('balances columns using positive thumbnail dimensions', () => {
      const { columns, distributePosts } = useMasonryColumns({ initialColumnCount: 2 })

      distributePosts(
        [createMockPost(1, 300, 400), createMockPost(2, 300, 100), createMockPost(3, 300, 100)],
        300
      )

      expect(columns.value.map((column) => column.map((post) => post.id))).toEqual([
        ['post-1'],
        ['post-2', 'post-3'],
      ])
    })

    it('should distribute posts to columns', () => {
      const { columns, distributePosts } = useMasonryColumns({ initialColumnCount: 3 })

      const posts = [createMockPost(1), createMockPost(2), createMockPost(3)]

      distributePosts(posts, 300, false)

      const totalPosts = columns.value.reduce((sum, col) => sum + col.length, 0)
      expect(totalPosts).toBe(3)
    })

    it('should append posts when append is true', () => {
      const { columns, distributePosts } = useMasonryColumns({ initialColumnCount: 2 })

      const firstBatch = [createMockPost(1), createMockPost(2)]
      const secondBatch = [createMockPost(3), createMockPost(4)]

      distributePosts(firstBatch, 300, false)
      const firstTotal = columns.value.reduce((sum, col) => sum + col.length, 0)
      expect(firstTotal).toBe(2)

      distributePosts(secondBatch, 300, true)
      const secondTotal = columns.value.reduce((sum, col) => sum + col.length, 0)
      expect(secondTotal).toBe(4)
    })

    it('should clear columns when append is false', () => {
      const { columns, distributePosts } = useMasonryColumns({ initialColumnCount: 2 })

      distributePosts([createMockPost(1), createMockPost(2)], 300, false)
      distributePosts([createMockPost(3)], 300, false)

      const total = columns.value.reduce((sum, col) => sum + col.length, 0)
      expect(total).toBe(1)
    })
  })

  describe('getColumnWidth', () => {
    it('should calculate column width correctly', () => {
      const { getColumnWidth } = useMasonryColumns({ initialColumnCount: 3 })

      // (1000 - 32) / 3 = 322.67
      const width = getColumnWidth(1000)
      expect(width).toBeCloseTo(322.67, 1)
    })
  })

  it.each([0, 12])('balances untitled posts at a column width of %i', (width) => {
    const { columns, columnHeights, distributePosts } = useMasonryColumns({ initialColumnCount: 2 })
    const posts = Array.from({ length: 4 }, (_, index) => ({
      ...createMockPost(index + 1),
      title: '',
    }))

    distributePosts(posts, width)

    expect(columns.value.map((column) => column.length)).toEqual([2, 2])
    expect(columnHeights.value.every((height) => Number.isFinite(height) && height > 0)).toBe(true)
  })

  describe('redistribute', () => {
    it('should redistribute all posts to new column layout', () => {
      const { columns, columnCount, distributePosts, redistribute } = useMasonryColumns({
        initialColumnCount: 2,
      })

      const posts = [createMockPost(1), createMockPost(2), createMockPost(3), createMockPost(4)]

      distributePosts(posts, 300, false)

      columnCount.value = 4
      redistribute(posts, 250)

      expect(columns.value.length).toBe(4)
      const total = columns.value.reduce((sum, col) => sum + col.length, 0)
      expect(total).toBe(4)
    })
  })

  describe('recalculateColumnHeights', () => {
    it('updates the shortest column for the new width without moving existing posts', () => {
      const { columns, columnHeights, distributePosts, recalculateColumnHeights } =
        useMasonryColumns()
      const posts = [
        createMockPost(1, 100, 120),
        createMockPost(2, 100, 40),
        createMockPost(3, 100, 200),
        createMockPost(4, 100, 40),
      ]
      distributePosts(posts, 410)
      const originalColumns = columns.value
      const originalRows = [...columns.value]
      expect(columnHeights.value).toEqual([644, 632, 972])

      recalculateColumnHeights(310)

      expect(columnHeights.value).toEqual([524, 552, 772])
      expect(columns.value).toBe(originalColumns)
      for (const [index, column] of columns.value.entries()) {
        expect(column).toBe(originalRows[index])
      }
      expect(columns.value.map((column) => column.map((post) => post.id))).toEqual([
        ['post-1'],
        ['post-2', 'post-4'],
        ['post-3'],
      ])

      distributePosts([createMockPost(5)], 310, true)
      expect(columns.value.map((column) => column.map((post) => post.id))).toEqual([
        ['post-1', 'post-5'],
        ['post-2', 'post-4'],
        ['post-3'],
      ])
    })

    it('keeps empty columns at zero', () => {
      const { columns, columnHeights, recalculateColumnHeights } = useMasonryColumns()

      recalculateColumnHeights(310)

      expect(columnHeights.value).toEqual([0, 0, 0])
      expect(columns.value).toEqual([[], [], []])
    })
  })

  describe('distributePostsRoundRobin', () => {
    it('should distribute posts evenly using round robin', () => {
      const { columns, initColumns, distributePostsRoundRobin } = useMasonryColumns({
        initialColumnCount: 3,
      })

      initColumns()
      const posts = [
        createMockPost(1),
        createMockPost(2),
        createMockPost(3),
        createMockPost(4),
        createMockPost(5),
        createMockPost(6),
      ]

      distributePostsRoundRobin(posts, 0)

      expect(columns.value[0]?.length).toBe(2)
      expect(columns.value[1]?.length).toBe(2)
      expect(columns.value[2]?.length).toBe(2)
    })
  })
})
