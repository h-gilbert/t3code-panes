import type { WorkspacePaneIndex } from "./workspacePaneStore";

export const PANE_DRAG_START_THRESHOLD_PX = 6;
export const PANE_DETACH_EDGE_PX = 24;

const DEFAULT_DETACHED_POPUP_MIN_WIDTH = 820;
const DEFAULT_DETACHED_POPUP_MIN_HEIGHT = 640;

const IGNORED_PANE_DRAG_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  "[data-workspace-pane-no-drag]",
  '[data-slot="menu-trigger"]',
].join(",");

export interface WorkspacePaneHitRect {
  readonly index: WorkspacePaneIndex;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export function isPaneDragTargetIgnored(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(IGNORED_PANE_DRAG_SELECTOR) !== null;
}

export function isPointOutsideWorkspaceWindow(input: {
  readonly clientX: number;
  readonly clientY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly thresholdPx?: number;
}): boolean {
  const threshold = input.thresholdPx ?? PANE_DETACH_EDGE_PX;
  return (
    input.clientX < -threshold ||
    input.clientX > input.viewportWidth + threshold ||
    input.clientY < -threshold ||
    input.clientY > input.viewportHeight + threshold
  );
}

export function findHoveredWorkspacePaneIndex(input: {
  readonly clientX: number;
  readonly clientY: number;
  readonly paneRects: readonly WorkspacePaneHitRect[];
  readonly sourceIndex: WorkspacePaneIndex;
}): WorkspacePaneIndex | null {
  for (const rect of input.paneRects) {
    if (rect.index === input.sourceIndex) continue;
    if (
      input.clientX >= rect.left &&
      input.clientX <= rect.right &&
      input.clientY >= rect.top &&
      input.clientY <= rect.bottom
    ) {
      return rect.index;
    }
  }
  return null;
}

export function buildDetachedBrowserWindowFeatures(input: {
  readonly screenX: number;
  readonly screenY: number;
  readonly preferredSize?: { readonly width: number; readonly height: number };
}): string {
  const width = Math.max(
    DEFAULT_DETACHED_POPUP_MIN_WIDTH,
    Math.round(input.preferredSize?.width ?? DEFAULT_DETACHED_POPUP_MIN_WIDTH),
  );
  const height = Math.max(
    DEFAULT_DETACHED_POPUP_MIN_HEIGHT,
    Math.round(input.preferredSize?.height ?? DEFAULT_DETACHED_POPUP_MIN_HEIGHT),
  );
  const left = Math.round(input.screenX - width / 2);
  const top = Math.round(input.screenY - 44);
  return `popup,width=${width},height=${height},left=${left},top=${top}`;
}
