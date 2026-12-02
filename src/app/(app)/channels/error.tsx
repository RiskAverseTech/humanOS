'use client'

import { ErrorDisplay } from '@/components/ui/error-boundary'

export default function HumanChatError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return <ErrorDisplay error={error} reset={reset} title="Human chat unavailable" reportContext="human-chat" />
}
