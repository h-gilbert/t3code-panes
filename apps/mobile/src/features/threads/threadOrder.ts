import * as ThreadOrder from "@t3tools/client-runtime/state/thread-order";
import {
  type ActiveOrder,
  activeThreadSortKey,
  sortActiveThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";

import { mSource } from "gt-react-native";

type ThreadActivityInput = {
  readonly activeOrderKey?: string | null;
  readonly environmentId?: string;
  readonly createdAt: string;
  readonly latestRun?: { readonly completedAt: string | null } | null;
  readonly latestUserMessageAt?: string | null;
  readonly unsettledAt?: string | null;
};

/** Only user prompts, completed turns and explicit un-settle can update a row's activity time. */
export function threadListV2ActivityTimestamp(thread: ThreadActivityInput): string {
  let latest = thread.createdAt;
  let latestMs = Date.parse(latest) || 0;
  for (const candidate of [
    thread.latestUserMessageAt,
    thread.latestRun?.completedAt,
    thread.unsettledAt,
  ]) {
    if (candidate == null) continue;
    const timestamp = Date.parse(candidate);
    if (timestamp > latestMs) {
      latest = candidate;
      latestMs = timestamp;
    }
  }
  return latest;
}

function mobileActiveOrderInput(thread: ThreadActivityInput) {
  return {
    createdAt: threadListV2ActivityTimestamp(thread),
    activeOrderKey: thread.activeOrderKey,
  };
}

const mobileOrder: ActiveOrder<ThreadActivityInput> = {
  key: (thread) => activeThreadSortKey(mobileActiveOrderInput(thread)),
  arrangedKey: (thread) => thread.activeOrderKey ?? null,
};

export function createThreadMovePlanner(
  input: Parameters<typeof ThreadOrder.createThreadMovePlanner>[0],
) {
  return ThreadOrder.createThreadMovePlanner({ ...input, activeOrder: mobileOrder });
}

export function computeThreadMoveAvailability(
  input: Parameters<typeof ThreadOrder.computeThreadMoveAvailability>[0],
) {
  return ThreadOrder.computeThreadMoveAvailability({ ...input, activeOrder: mobileOrder });
}

export function sortThreadsForListV2<T extends ThreadActivityInput & { readonly id: string }>(
  threads: readonly T[],
  context?: readonly T[],
): T[] {
  return sortActiveThreadsByOrderKey(threads, mobileOrder, context);
}

export {
  applyPendingThreadOrder,
  createPendingThreadOrder,
  reconcilePendingThreadOrder,
  threadDropLifecycle,
  threadOrderAfterMove,
  type PendingThreadOrder,
  type ThreadDragSection,
  type ThreadMoveAvailability,
  type ThreadMoveDestination,
} from "@t3tools/client-runtime/state/thread-order";

export type OrderRow = ThreadOrder.OrderRow & ThreadActivityInput;

export function threadDragAction(
  source: ThreadOrder.ThreadDragSection,
  destination: ThreadOrder.ThreadDragSection,
  resolve = mSource,
) {
  return ThreadOrder.threadDragAction(source, destination, resolve);
}
