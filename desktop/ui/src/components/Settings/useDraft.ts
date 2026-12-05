import { useState } from 'react'
import type { ShowConfig } from '../../types'

/** Changes a private copy of the settings; the original is never mutated. */
export type Update = (change: (draft: ShowConfig) => void) => void

export function useDraft() {
  const [draft, setDraft] = useState<ShowConfig | null>(null)
  const update: Update = change => setDraft(current => {
    if (!current) return current
    const next = structuredClone(current)
    change(next)
    return next
  })
  return { draft, setDraft, update }
}

/** Sets a key, or removes it when the value is undefined. */
export function put<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) {
  if (value === undefined) delete target[key]
  else target[key] = value
}
