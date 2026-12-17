/** Share the rendered order between row lookups, selection, and jump shortcuts. */
export function orderSidebarThreads<T>(
  pinnedThreads: readonly T[],
  visibleActiveThreads: readonly T[],
  visibleWorkingThreads: readonly T[],
  visibleSnoozedThreads: readonly T[],
  renderedSettledThreads: readonly T[],
) {
  return [
    ...pinnedThreads,
    ...visibleActiveThreads,
    ...visibleWorkingThreads,
    ...visibleSnoozedThreads,
    ...renderedSettledThreads,
  ];
}
