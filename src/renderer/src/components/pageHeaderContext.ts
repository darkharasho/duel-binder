import { createContext, useContext } from 'react'

/**
 * The big condensed page title: 96 px, 56 px in a page area under 900 px. For a page that draws its
 * own h1.
 */
export const PAGE_TITLE = 'font-display text-[56px] leading-[.8] @min-[900px]/page:text-[96px]'

/** True inside a desktop page header while its pinned row is held at the top of the page. */
export const PinnedContext = createContext(false)
export const usePinned = (): boolean => useContext(PinnedContext)
