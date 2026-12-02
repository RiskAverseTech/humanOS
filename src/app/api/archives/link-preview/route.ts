import { handleLinkPreviewRequest } from '@/lib/link-preview/handler'

export const runtime = 'nodejs'

/** Previews for imported archives: allowlisted hosts only. */
export async function GET(request: Request) {
  return handleLinkPreviewRequest(request, 'allowlist')
}
