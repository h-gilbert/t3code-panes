import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestLinkedThreadsResult } from "@t3tools/contracts/pullRequest";

import type { DraftId } from "./composerDraftStore";
import {
  setCommandPaletteProjectSelectionHandler,
  dispatchCommandPalette,
  isCommandPaletteMounted,
  isCommandPalettePopupMounted,
  useCommandPaletteStore,
} from "./commandPaletteStore";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

export interface CommandPaletteLinkedThreads {
  readonly environmentId: EnvironmentId;
  readonly threads: PullRequestLinkedThreadsResult["threads"];
}

export interface CommandPaletteOpenDetail {
  readonly open?: "add-local-project" | "add-project" | "new-thread-in" | "resume-thread";
  readonly onProjectSelected?: (projectRef: ScopedProjectRef) => void;
  /** With add-project: the draft the new project is picked for. */
  readonly draftId?: DraftId | null;
  readonly query?: string;
  readonly linkedThreads?: CommandPaletteLinkedThreads;
}

export function openCommandPalette(detail: CommandPaletteOpenDetail = {}): void {
  // With no palette on screen (e.g. /pair) the request is dropped; kept in the
  // store, it would pop a stale palette once the app shell mounts.
  if (!isCommandPaletteMounted()) return;
  setCommandPaletteProjectSelectionHandler(detail.onProjectSelected);
  if (detail.open === "add-local-project") {
    dispatchCommandPalette({ _tag: "OpenAddLocalProject" });
  } else if (detail.open === "resume-thread") {
    dispatchCommandPalette({ _tag: "OpenResumeThread" });
  } else if (detail.open === "new-thread-in") {
    dispatchCommandPalette({ _tag: "OpenNewThreadIn" });
  } else if (detail.open === "add-project") {
    dispatchCommandPalette({
      _tag: "OpenAddProject",
      ...(detail.draftId ? { draftId: detail.draftId } : {}),
    });
  } else if (detail.query !== undefined) {
    dispatchCommandPalette({
      _tag: "OpenSearch",
      query: detail.query,
      ...(detail.linkedThreads ? { linkedThreads: detail.linkedThreads } : {}),
    });
  } else {
    dispatchCommandPalette({ _tag: "SetOpen", open: true });
  }
}

/**
 * True while the palette popup is on screen, including its closing animation. The palette opens
 * in the main window only, so it never covers `view` when that is a thread pop-out.
 */
export function isCommandPaletteOpen(view?: Window): boolean {
  return (
    (view === undefined || view === window) &&
    (useCommandPaletteStore.getState().open || isCommandPalettePopupMounted())
  );
}
