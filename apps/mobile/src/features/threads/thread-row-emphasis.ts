import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

/**
 * The row recedes (dims to 0.55 opacity with regular-weight title) only while its thread is busy.
 * Finished ready threads keep full-contrast foreground color and medium weight regardless of read
 * state.
 */
export function shouldFadeThreadRow(input: {
  readonly status: ThreadListStatus;
  readonly selected: boolean;
}): boolean {
  return (
    !input.selected &&
    (input.status === "preparing" || input.status === "working" || input.status === "waiting")
  );
}
