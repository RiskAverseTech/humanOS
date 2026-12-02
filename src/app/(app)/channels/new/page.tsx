import { getArchivedHumanChannels, getHumanChannels } from '../actions'
import { HumanChatShell } from '../shell'

export default async function HumanChatNewPage() {
  const [channels, archivedChannels] = await Promise.all([getHumanChannels(), getArchivedHumanChannels()])

  return (
    <HumanChatShell channels={channels} archivedChannels={archivedChannels}>
      <div style={{ display: 'grid', placeItems: 'center', height: '60vh', color: 'var(--color-text-muted)' }}>
        <p>Create a channel to start chatting with your community.</p>
      </div>
    </HumanChatShell>
  )
}
