import { useEffect, useRef } from 'react'

/**
 * What Android's back button (and back gesture) closes, newest first: an open dialog, sheet
 * or menu (closed with Escape, which they all answer), then the screens and pages that registered with
 * useBackHandler (a set or binder that's open, the scanner, Review, a page that isn't Home).
 * src/phone/backButton.ts takes the button; elsewhere nothing presses it.
 */

type Handler = { current: () => void }
const handlers: Handler[] = []

/** While `active`, back calls `onBack` (the latest one given) before anything opened earlier. */
export function useBackHandler(active: boolean, onBack: () => void): void {
  const ref = useRef(onBack)
  useEffect(() => {
    ref.current = onBack
  })
  useEffect(() => {
    if (!active) return
    const entry: Handler = { current: () => ref.current() }
    handlers.push(entry)
    return () => {
      const i = handlers.indexOf(entry)
      if (i >= 0) handlers.splice(i, 1)
    }
  }, [active])
}

const openInPage: Handler[] = []

/**
 * For what a page shows in place of its list: an open set, binder, deck or friend. Back closes it,
 * and so does `closeOpenInPage`.
 */
export function useOpenInPage(onBack: () => void): void {
  useBackHandler(true, onBack)
  const ref = useRef(onBack)
  useEffect(() => {
    ref.current = onBack
  })
  useEffect(() => {
    const entry: Handler = { current: () => ref.current() }
    openInPage.push(entry)
    return () => void openInPage.splice(openInPage.indexOf(entry), 1)
  }, [])
}

/** Goes back to the page's list from what's open in it. False when the list is what shows. */
export function closeOpenInPage(): boolean {
  // The outermost: a friend's deck closes with the friend.
  const outer = openInPage.at(0)
  outer?.current()
  return outer !== undefined
}

/** What's open and closes on Escape: Radix dialogs, sheets and menus, and the picker. */
const OPEN_DIALOG =
  '[role="dialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="menu"][data-state="open"]'

/** Handles one press of back: true when something open took it, false when nothing is open. */
export function handleBack(): boolean {
  if (typeof document !== 'undefined' && document.querySelector(OPEN_DIALOG)) {
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return true
  }
  const top = handlers.at(-1)
  if (!top) return false
  top.current()
  return true
}
