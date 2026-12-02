import { redirect } from 'next/navigation'
import { getHumanChannels } from './actions'

export default async function HumanChatIndexPage() {
  const channels = await getHumanChannels()
  if (channels.length > 0) {
    redirect(`/channels/${channels[0].id}`)
  }
  redirect('/channels/new')
}
