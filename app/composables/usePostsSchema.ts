import { isRenderablePost, type IPost } from '~/assets/js/post.dto'

export const POSTS_SCHEMA_LIMIT = 8

export function buildPostsSchemaNodes(posts: readonly IPost[]) {
  return posts
    .filter(isRenderablePost)
    .slice(0, POSTS_SCHEMA_LIMIT)
    .map((post) => {
      if (post.media_type === 'video') {
        return defineVideo({
          url: post.high_res_file.url,
          thumbnailUrl: post.preview_file.url,
          height: post.high_res_file.height,
          width: post.high_res_file.width,
          isFamilyFriendly: false
        })
      }

      return defineImage({
        url: post.high_res_file.url,
        height: post.high_res_file.height,
        width: post.high_res_file.width,
        caption: [...post.tags.character, ...post.tags.copyright].join(', '),
        author: post.tags.artist.length ? post.tags.artist.join(', ') : undefined,
        isFamilyFriendly: false
      })
    })
}
