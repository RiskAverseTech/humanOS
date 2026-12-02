import { SearchClient } from './search-client'

type SearchPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = (await searchParams) ?? {}
  const rawQuery = Array.isArray(params.q) ? params.q[0] : params.q
  return <SearchClient initialQuery={rawQuery ?? ''} />
}
