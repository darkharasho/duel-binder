import { useEffect, useRef } from 'react'

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const OVER_THE_PAGE = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/** The number keys pick a side by its place, from `1`; not while typing or with a dialog open. */
export function useSideKeys(count: number, onPick: (index: number) => void): void {
  const pick = useRef(onPick)
  useEffect(() => {
    pick.current = onPick
  })
  useEffect(() => {
    if (count === 0) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || !/^[1-9]$/.test(e.key)) return
      const index = Number(e.key) - 1
      if (index >= count) return
      if (e.target instanceof Element && e.target.closest(TYPING)) return
      if (document.querySelector(OVER_THE_PAGE)) return
      // A focused dropdown would take the key as well, and pick something of its own.
      e.preventDefault()
      e.stopPropagation()
      pick.current(index)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [count])
}
