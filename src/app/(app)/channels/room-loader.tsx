'use client'

import dynamic from 'next/dynamic'

/**
 * The chat room renders only in the browser. Client-only dynamic imports must
 * be declared in a Client Component, so the page imports this loader instead
 * of calling next/dynamic itself.
 */
export const HumanChatRoom = dynamic(
  () => import('./room').then((m) => m.HumanChatRoom),
  {
    ssr: false,
    loading: () => (
      <div style={{ padding: '1rem', color: 'var(--text-muted)' }}>
        Loading chat...
      </div>
    ),
  }
)
