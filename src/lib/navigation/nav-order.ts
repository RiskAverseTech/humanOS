export const NAV_ORDER_STORAGE_KEY = 'humanos_nav_order_v1'
export const NAV_ORDER_CHANGED_EVENT = 'humanos-nav-order-changed'

export const NAV_ORDER_OPTIONS = [
  { id: '/dashboard', label: 'Home' },
  { id: '/search', label: 'Search' },
  { id: '/notes', label: 'Notes' },
  { id: '/vault', label: 'Vault' },
  { id: '/todos', label: 'To Dos' },
  { id: '/channels', label: 'Human Chat' },
  { id: '/chat', label: 'AI Chat' },
  { id: '/images', label: 'Media' },
  { id: '/archives', label: 'Archives' },
] as const

export type NavOrderId = (typeof NAV_ORDER_OPTIONS)[number]['id']

export function normalizeNavOrder(input: string[] | null | undefined): NavOrderId[] {
  const allowed = new Set<string>(NAV_ORDER_OPTIONS.map((o) => o.id))
  const picked: NavOrderId[] = []
  for (const id of input ?? []) {
    if (allowed.has(id) && !picked.includes(id as NavOrderId)) {
      picked.push(id as NavOrderId)
    }
  }
  for (const option of NAV_ORDER_OPTIONS) {
    if (!picked.includes(option.id)) picked.push(option.id)
  }
  return picked
}

export function readNavOrder(): NavOrderId[] {
  try {
    const raw = window.localStorage.getItem(NAV_ORDER_STORAGE_KEY)
    if (!raw) return normalizeNavOrder([])
    return normalizeNavOrder(JSON.parse(raw) as string[])
  } catch {
    return normalizeNavOrder([])
  }
}

export function writeNavOrder(order: NavOrderId[]) {
  try {
    window.localStorage.setItem(NAV_ORDER_STORAGE_KEY, JSON.stringify(normalizeNavOrder(order)))
    window.dispatchEvent(new Event(NAV_ORDER_CHANGED_EVENT))
  } catch {
    // ignore localStorage issues
  }
}
