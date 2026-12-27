import { describe, expect, it } from "vite-plus/test";

import {
  buildDetachedBrowserWindowFeatures,
  findHoveredWorkspacePaneIndex,
  isPaneDragTargetIgnored,
  isPointOutsideWorkspaceWindow,
  PANE_DETACH_EDGE_PX,
} from "./workspacePaneDrag";

describe("isPointOutsideWorkspaceWindow", () => {
  it("returns false while inside the window or within the edge hysteresis", () => {
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: 400,
        clientY: 300,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(false);
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: -PANE_DETACH_EDGE_PX,
        clientY: 800 + PANE_DETACH_EDGE_PX,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(false);
  });

  it("returns true once the cursor crosses past any edge threshold", () => {
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: -(PANE_DETACH_EDGE_PX + 1),
        clientY: 200,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(true);
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: 1200 + PANE_DETACH_EDGE_PX + 1,
        clientY: 200,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(true);
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: 500,
        clientY: -(PANE_DETACH_EDGE_PX + 1),
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(true);
    expect(
      isPointOutsideWorkspaceWindow({
        clientX: 500,
        clientY: 800 + PANE_DETACH_EDGE_PX + 1,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toBe(true);
  });
});

describe("findHoveredWorkspacePaneIndex", () => {
  const paneRects = [
    { index: 0 as const, left: 0, right: 500, top: 40, bottom: 800 },
    { index: 1 as const, left: 501, right: 1000, top: 40, bottom: 800 },
  ];

  it("returns the hovered sibling pane and ignores the source pane", () => {
    expect(
      findHoveredWorkspacePaneIndex({
        clientX: 700,
        clientY: 200,
        paneRects,
        sourceIndex: 0,
      }),
    ).toBe(1);
    expect(
      findHoveredWorkspacePaneIndex({
        clientX: 200,
        clientY: 200,
        paneRects,
        sourceIndex: 0,
      }),
    ).toBeNull();
    expect(
      findHoveredWorkspacePaneIndex({
        clientX: 200,
        clientY: 10,
        paneRects,
        sourceIndex: 0,
      }),
    ).toBeNull();
  });
});

describe("isPaneDragTargetIgnored", () => {
  it("ignores non-elements cleanly", () => {
    expect(isPaneDragTargetIgnored(null)).toBe(false);
  });
});

describe("buildDetachedBrowserWindowFeatures", () => {
  it("centers the popup horizontally at screenX and aligns its top near screenY", () => {
    expect(
      buildDetachedBrowserWindowFeatures({
        screenX: 2000,
        screenY: 300,
        preferredSize: { width: 900, height: 700 },
      }),
    ).toBe("popup,width=900,height=700,left=1550,top=256");
  });

  it("enforces minimum detached popup dimensions", () => {
    expect(
      buildDetachedBrowserWindowFeatures({
        screenX: 500,
        screenY: 100,
        preferredSize: { width: 320, height: 240 },
      }),
    ).toBe("popup,width=820,height=640,left=90,top=56");
  });
});
