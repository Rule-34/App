import { withQuery } from 'ufo'
import type { IPost } from './post.dto'

export function isNamedTag(tag: string, posts: readonly Pick<IPost, 'tags'>[]): boolean {
  const wanted = tag.toLowerCase()
  if (!wanted) return false

  return posts.some((post) =>
    [...post.tags.character, ...post.tags.copyright].some((name) => name.toLowerCase() === wanted)
  )
}

export function buildTagLandingAiChatUrl(template: string, query: string): string | null {
  if (!template) return null
  return withQuery(template.replace('{query}', encodeURIComponent(query)), { subid: 'tag_page' })
}
