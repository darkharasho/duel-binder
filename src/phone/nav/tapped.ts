import type { Page } from '@/components/AppShell'

/** The page just tapped in a row of tabs. Every page draws its own row, so the tapped tab goes. */
let tapped: Page | null = null

/** Notes a tab tapped in a row, so the next page's row can take the focus. */
export function noteTapped(page: Page): void {
  tapped = page
}

/** True once for the page just tapped. False for a page opened any other way. */
export function takeTapped(page: Page): boolean {
  const mine = tapped === page
  tapped = null
  return mine
}
