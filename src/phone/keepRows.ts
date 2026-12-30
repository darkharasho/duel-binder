import { QueryObserver, type QueryClient } from '@tanstack/react-query'

/**
 * Keeps the rows the pages on screen have read until the returned function is called. A page hidden
 * behind the scanner stops reading, and its rows would be dropped a few minutes into a long scan,
 * its list with them. They're kept, not refetched: a change waits until the page shows.
 */
export function keepRows(qc: QueryClient): () => void {
  const kept = qc
    .getQueryCache()
    .findAll({ type: 'active' })
    .map((q) =>
      new QueryObserver(qc, { ...q.options, queryKey: q.queryKey, enabled: false }).subscribe(
        () => {}
      )
    )
  return () => kept.forEach((release) => release())
}
