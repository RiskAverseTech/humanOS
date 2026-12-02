import { updateSession } from '@/lib/supabase/middleware'
import type { NextRequest } from 'next/server'

// Next.js 16 calls this file proxy.ts; earlier versions called it middleware.ts.
export async function proxy(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, manifest, service worker, offline page (PWA files)
     * - public folder assets
     */
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
