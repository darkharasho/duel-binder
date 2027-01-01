import { createContext, useContext } from 'react'
import { isPhone } from './platform'

/** The phone app's navigation: the desktop's sidebar, a slim rail down one side, or bottom tabs. */
export type PhoneFrame = 'sidebar' | 'rail' | 'tabs'
/** The safe-area insets, in CSS px. */
export type Insets = { top: number; right: number; bottom: number; left: number }

/** The frame that fits a window and its insets. Never decided from the device model. */
export function pickFrame(width: number, height: number, insets: Insets): PhoneFrame {
  // Room for the sidebar beside a page; the height keeps a phone on its side out.
  if (width - insets.left - insets.right >= 600 && height >= 560) return 'sidebar'
  // A strip down the right side only (a closed folding iPhone) takes the rail. A regular iPhone on
  // its side has insets on both.
  return insets.right >= 60 && insets.left < 60 ? 'rail' : 'tabs'
}

/** The frame the phone shell is in. Null outside it: on the desktop, the web and in tests. */
export const PhoneFrameContext = createContext<PhoneFrame | null>(null)

/** Whether the phone's window is taller than wide, whatever the keyboard covers. False elsewhere. */
export const TallWindowContext = createContext(false)

/** True in the rail frame, where the game switch goes under a page's title. */
export const useRailFrame = (): boolean => useContext(PhoneFrameContext) === 'rail'

/** True in the tabs frame, where the game switch goes beside a page's title. */
export const useTabsFrame = (): boolean => useContext(PhoneFrameContext) === 'tabs'

/** The tabs of the group the page is in, for under its title. Null outside the tabs frame. */
export const GroupTabsContext = createContext<React.ReactNode>(null)

/** The switch to a page the rail has no icon for, for beside the game pill. Null in other frames. */
export const PageToggleContext = createContext<React.ReactNode>(null)

/** True where a page takes its phone layout: the phone app in any frame but the sidebar. */
export function useCompactLayout(): boolean {
  const frame = useContext(PhoneFrameContext)
  return isPhone() && frame !== 'sidebar'
}

/**
 * How the phone shows an open card. `full`: it fills the screen, with the details on a drawer under
 * it. `tall`: the same on an upright tablet or open foldable, the card kept to part of the height.
 * `beside`: the card floats over the page, left of a panel with the details, as on the desktop.
 */
export type CardLayout = 'full' | 'tall' | 'beside'

/** The open card's layout; `beside` off the phone. Only the sidebar frame goes by the window's shape. */
export function useCardLayout(): CardLayout {
  const compact = useCompactLayout()
  const tall = useContext(TallWindowContext)
  return compact ? 'full' : tall ? 'tall' : 'beside'
}
