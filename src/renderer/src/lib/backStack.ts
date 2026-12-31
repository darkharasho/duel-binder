import { useEffect, useRef, useState } from 'react'

/**
 * What Android's back button (and back gesture) closes, newest first: an open dialog, sheet
 * or menu (closed with Escape, which they all answer), then the screens and pages that registered with
 * useBackHandler (a set or binder that's open, the scanner, Review, a page that isn't Home).
 * src/phone/backButton.ts takes the button; elsewhere nothing presses it.
 */

interface Handler {
  /** When it opened. What's inside it opened later. */
  order: number
  run: () => void
}
const handlers: Handler[] = []
const openInPage: Handler[] = []

let opened = 0
const nextOrder = (): number => ++opened

/**
 * When this opened, counted as it renders: the outer part comes first, and a page hidden and shown
 * again keeps its place. Effects would count the inner part first, both times.
 */
function useOrder(active: boolean): number {
  const [order, setOrder] = useState(() => (active ? nextOrder() : 0))
  const [was, setWas] = useState(active)
  if (was !== active) {
    setWas(active)
    if (active) setOrder(nextOrder())
  }
  return order
}

/** Keeps `onBack` (the latest one given) in `list` while `active`, in the order things opened. */
function useListed(list: Handler[], active: boolean, onBack: () => void): void {
  const order = useOrder(active)
  const ref = useRef(onBack)
  useEffect(() => {
    ref.current = onBack
  })
  useEffect(() => {
    if (!active) return
    const entry: Handler = { order, run: () => ref.current() }
    const after = list.findIndex((h) => h.order > order)
    list.splice(after < 0 ? list.length : after, 0, entry)
    return () => void list.splice(list.indexOf(entry), 1)
  }, [list, active, order])
}

/** While `active`, back calls `onBack` (the latest one given) before anything opened earlier. */
export function useBackHandler(active: boolean, onBack: () => void): void {
  useListed(handlers, active, onBack)
}

/**
 * For what a page shows in place of its list: an open set, binder, deck or friend. Back closes it,
 * and so does `closeOpenInPage`.
 */
export function useOpenInPage(onBack: () => void): void {
  useListed(handlers, true, onBack)
  useListed(openInPage, true, onBack)
}

/** Goes back to the page's list from what's open in it. False when the list is what shows. */
export function closeOpenInPage(): boolean {
  // The outermost: a friend's deck closes with the friend.
  const outer = openInPage.at(0)
  outer?.run()
  return outer !== undefined
}

/** What's open and closes on Escape: Radix dialogs, sheets and menus, and the picker. */
const OPEN_DIALOG =
  '[role="dialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="menu"][data-state="open"]'

/** Whether a dialog, sheet or menu is open. */
export const dialogOpen = (): boolean =>
  typeof document !== 'undefined' && document.querySelector(OPEN_DIALOG) !== null

/** Closes the dialog, sheet or menu on top. False when none is open. */
export function closeDialog(): boolean {
  if (!dialogOpen()) return false
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  return true
}

/** Handles one press of back: true when something open took it, false when nothing is open. */
export function handleBack(): boolean {
  if (closeDialog()) return true
  const top = handlers.at(-1)
  if (!top) return false
  top.run()
  return true
}
