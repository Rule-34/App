import { withQuery } from 'ufo'
import type { IPost, IPostTags } from './post.dto'

export type PostTagCategory = keyof IPostTags
export type AiChatTagCategory = 'character' | 'copyright'

const tagCategoryOrder: readonly PostTagCategory[] = ['character', 'copyright', 'artist', 'general', 'meta']

export function classifyTagFromPosts(tag: string, posts: readonly Pick<IPost, 'tags'>[]): PostTagCategory | null {
  const normalizedTag = tag.trim().toLowerCase()
  if (!normalizedTag) return null

  for (const category of tagCategoryOrder) {
    if (posts.some((post) => post.tags[category].some((entry) => entry.trim().toLowerCase() === normalizedTag))) {
      return category
    }
  }

  return null
}

export function isAiChatEligibleCategory(category: PostTagCategory | null): category is AiChatTagCategory {
  return category === 'character' || category === 'copyright'
}

export function buildTagLandingAiChatUrl(template: string, query: string): string | null {
  const trimmedTemplate = template.trim()
  const trimmedQuery = query.trim()

  if (!trimmedTemplate || !trimmedQuery) return null

  const resolved = trimmedTemplate.replace('{query}', encodeURIComponent(trimmedQuery))
  return withQuery(resolved, { subid: 'tag_page' })
}

export function getAiChatPartner(url: string): string {
  const hostname = URL.parse(url)
    ?.hostname.toLowerCase()
    .replace(/^www\./, '')
  const partner = hostname?.split('.')[0]
  return partner || 'unknown'
}
