'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { deleteArchiveSourceAction, updateArchiveSourceAccentAction } from './actions'
import { SOURCE_ACCENT_COLORS } from './source-branding'
import styles from './archives.module.css'

type Props = {
  sourceId: string
  sourceName: string
  accentColor: string
}

export function ArchiveSourceControls({ sourceId, sourceName, accentColor }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  function changeColor(event: React.ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value
    startTransition(async () => {
      const result = await updateArchiveSourceAccentAction(sourceId, next)
      if (!result.ok) {
        window.alert(result.error)
        return
      }
      router.refresh()
    })
  }

  function remove() {
    if (isPending) return
    const confirmed = window.confirm(
      `Delete the imported source "${sourceName}" with all of its channels and messages? This cannot be undone.`
    )
    if (!confirmed) return
    startTransition(async () => {
      const result = await deleteArchiveSourceAction(sourceId)
      if (!result.ok) {
        window.alert(result.error)
        return
      }
      router.refresh()
    })
  }

  return (
    <div className={styles.sourceControls}>
      <label className={styles.sourceColorLabel}>
        <span>Colour</span>
        <select className={styles.input} value={accentColor} onChange={changeColor} disabled={isPending}>
          {SOURCE_ACCENT_COLORS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className={styles.deleteSourceBtn} onClick={remove} disabled={isPending}>
        {isPending ? 'Working...' : 'Delete source'}
      </button>
    </div>
  )
}
