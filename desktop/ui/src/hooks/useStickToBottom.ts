import { useEffect, useLayoutEffect, useRef } from 'react'

/**
 * Keeps a scrolling list on its newest entry until the reader scrolls up.
 * Only the reader moving upwards releases it, so a banner appearing, a long
 * message or a hidden tab can't switch following off by accident.
 */
export function useStickToBottom<T extends HTMLElement>(content: unknown) {
  const ref = useRef<T>(null)
  const following = useRef(true)
  const lastTop = useRef(0)

  const settle = () => {
    const list = ref.current
    if (!list || list.clientHeight === 0) return // hidden
    list.scrollTop = following.current ? list.scrollHeight : lastTop.current
  }

  const onScroll = () => {
    const list = ref.current
    if (!list || list.clientHeight === 0) return
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 8) following.current = true
    else if (list.scrollTop < lastTop.current) following.current = false
    lastTop.current = list.scrollTop
  }

  useLayoutEffect(settle, [content]) // new entries

  useEffect(() => {
    // The list changing size: layout around it moved, or its tab was reopened
    const observer = new ResizeObserver(settle)
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])

  return { ref, onScroll }
}
