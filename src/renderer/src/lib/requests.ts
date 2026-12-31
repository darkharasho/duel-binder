/** The Friends button's name, with how many friend requests are waiting. */
export const requestsLabel = (label: string, waiting: number): string =>
  waiting > 0 ? `${label}, ${waiting} ${waiting === 1 ? 'request' : 'requests'}` : label
