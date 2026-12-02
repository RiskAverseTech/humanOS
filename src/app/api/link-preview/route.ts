import { handleLinkPreviewRequest } from '@/lib/link-preview/handler'

export const runtime = 'nodejs'

/** Previews for links members post in live chat: any public host, fetched defensively. */
export async function GET(request: Request) {
  return handleLinkPreviewRequest(request, 'public')
}
