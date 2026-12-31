import { describe, expect, it } from 'vitest'
import imgproxyProvider from '../../app/assets/js/nuxt-image/imgproxy.provider'
import { project } from '../../config/project'

function decodeImgproxySource(url: string) {
  const parsedUrl = URL.parse(url)

  if (!parsedUrl) {
    throw new Error(`Invalid imgproxy URL: ${url}`)
  }

  const encodedSource = parsedUrl.pathname.split('/').at(-1)

  if (!encodedSource) {
    throw new Error('Missing encoded imgproxy source')
  }

  const padded = encodedSource.padEnd(Math.ceil(encodedSource.length / 4) * 4, '=')
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

describe('imgproxy provider', () => {
  const defaultProviderOptions = {
    ...project.imgproxy,
    modifiers: {
      format: 'webp',
      width: 320
    }
  }

  const rollbackProviderOptions = {
    ...defaultProviderOptions,
    mediaProxyUrls: ['https://proxy-one.example.test/', 'https://proxy-two.example.test/']
  }

  it('routes Gelbooru media through internalProxyUrl by default with project.imgproxy config', () => {
    const sourceUrl = 'https://img4.gelbooru.com/images/fb/59/fb593a551b9f89548b9a4b47f4c3bac4.png'

    const image = imgproxyProvider().getImage(sourceUrl, defaultProviderOptions)
    const decodedSource = decodeImgproxySource(image.url)

    expect(project.imgproxy.mediaProxyUrls).toEqual([])
    expect(decodedSource).toBe(`${project.imgproxy.internalProxyUrl}${sourceUrl}`)
    expect(decodedSource).not.toContain('workers.dev')
  })

  it('keeps non-Gelbooru media on internalProxyUrl', () => {
    const sourceUrl = 'https://api-cdn.rule34.xxx/images/1234/example.png'

    const defaultImage = imgproxyProvider().getImage(sourceUrl, defaultProviderOptions)
    const rollbackImage = imgproxyProvider().getImage(sourceUrl, rollbackProviderOptions)

    expect(decodeImgproxySource(defaultImage.url)).toBe(`${project.imgproxy.internalProxyUrl}${sourceUrl}`)
    expect(decodeImgproxySource(rollbackImage.url)).toBe(`${project.imgproxy.internalProxyUrl}${sourceUrl}`)
  })

  it('deterministically routes Gelbooru media through mediaProxyUrls when explicitly configured for rollback', () => {
    const firstSourceUrl = 'https://img2.gelbooru.com/images/fb/59/fb593a551b9f89548b9a4b47f4c3bac4.png'
    const secondSourceUrl = 'https://img2.gelbooru.com/images/aa/bb/example.png'

    const firstImage = imgproxyProvider().getImage(firstSourceUrl, rollbackProviderOptions)
    const firstImageRepeat = imgproxyProvider().getImage(firstSourceUrl, rollbackProviderOptions)
    const secondImage = imgproxyProvider().getImage(secondSourceUrl, rollbackProviderOptions)
    const secondImageRepeat = imgproxyProvider().getImage(secondSourceUrl, rollbackProviderOptions)

    expect(decodeImgproxySource(firstImage.url)).toBe(
      'https://proxy-one.example.test/?q=https%3A%2F%2Fimg2.gelbooru.com%2Fimages%2Ffb%2F59%2Ffb593a551b9f89548b9a4b47f4c3bac4.png'
    )
    expect(decodeImgproxySource(firstImageRepeat.url)).toBe(decodeImgproxySource(firstImage.url))

    expect(decodeImgproxySource(secondImage.url)).toBe(
      'https://proxy-two.example.test/?q=https%3A%2F%2Fimg2.gelbooru.com%2Fimages%2Faa%2Fbb%2Fexample.png'
    )
    expect(decodeImgproxySource(secondImageRepeat.url)).toBe(decodeImgproxySource(secondImage.url))
  })
})
