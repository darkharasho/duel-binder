/** A badge's number. More than one digit wouldn't fit, so it stops at 9+. */
export const badgeText = (count: number): string => (count > 9 ? '9+' : String(count))
