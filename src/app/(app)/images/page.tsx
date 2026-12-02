import { getProfileNamesByUserIds } from '@/lib/supabase/profile'
import { getGeneratedImages, getHumanChatImages, getMemeImages } from './actions'
import { ImagesClient } from './images-client'

export default async function ImagesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const [images, memes, humanChatImages] = await Promise.all([getGeneratedImages(), getMemeImages(), getHumanChatImages()])
  const params = (await searchParams) ?? {}
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab
  const initialTab = rawTab === 'videos' || rawTab === 'memes' || rawTab === 'human-chat' ? rawTab : 'generated'
  const ownerIds = Array.from(
    new Set([
      ...images.map((image) => image.owner_id),
      ...memes.map((meme) => meme.owner_id),
      ...humanChatImages.map((image) => image.author_id).filter((id): id is string => !!id),
    ])
  )
  const ownerNames = await getProfileNamesByUserIds(ownerIds)
  return (
    <ImagesClient
      images={images}
      memes={memes}
      humanChatImages={humanChatImages}
      ownerNames={ownerNames}
      initialTab={initialTab}
    />
  )
}
