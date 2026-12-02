/**
 * Which links in a live chat message get a generic preview card.
 *
 * Any https link qualifies, except the ones the chat already renders in a
 * richer way (video, post, audio, GIF and store embeds, or media shown
 * inline). The server fetches previews defensively; see
 * src/lib/security/safe-fetch.ts.
 */
const RICH_EMBED_HOST_SUFFIXES = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'suno.com', 'giphy.com', 'tenor.com']
const INLINE_MEDIA_PATH = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mov|mp3|wav|ogg|m4a)$/i

function hostMatches(host: string, suffix: string) {
  return host === suffix || host.endsWith(`.${suffix}`)
}

export function isGenericPreviewUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    const path = url.pathname.toLowerCase()

    // X posts get the post embed; only shared Grok conversations get a card.
    if (hostMatches(host, 'x.com') || hostMatches(host, 'twitter.com')) {
      return path.startsWith('/i/grok/share/')
    }
    if (RICH_EMBED_HOST_SUFFIXES.some((suffix) => hostMatches(host, suffix))) return false
    if (hostMatches(host, 'store.steampowered.com') && /^\/app\/\d+/.test(path)) return false
    if (INLINE_MEDIA_PATH.test(path)) return false
    return true
  } catch {
    return false
  }
}
