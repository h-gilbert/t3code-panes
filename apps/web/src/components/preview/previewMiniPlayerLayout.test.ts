import { describe, expect, it } from "vite-plus/test";

import {
  clampPreviewMiniPlayerPosition,
  PREVIEW_MINI_PLAYER_EDGE_GAP,
  type PreviewMiniPlayerObstacles,
  resizePreviewMiniPlayer,
  resizeFloatingPreviewFrame,
  resolvePreviewMiniPlayerFrame,
} from "./previewMiniPlayerLayout";

const container = { width: 1_000, height: 700 };
const source = { width: 1_600, height: 1_000 };
const gap = PREVIEW_MINI_PLAYER_EDGE_GAP;
const composer = { left: 100, right: 900, height: 150 };
const obstacles: PreviewMiniPlayerObstacles = { composer, detailsCard: null };
const tallComposer: PreviewMiniPlayerObstacles = {
  composer: { ...composer, height: 300 },
  detailsCard: null,
};

describe("resolvePreviewMiniPlayerFrame", () => {
  it("fits a portrait phone's default preview inside the default box", () => {
    expect(
      resolvePreviewMiniPlayerFrame({
        width: null,
        position: null,
        source: { width: 390, height: 844 },
        container,
      }),
    ).toMatchObject({ width: 148, height: 320 });
  });

  it("shrinks to the space above the composer without losing the stored width", () => {
    const frame = resolvePreviewMiniPlayerFrame({
      width: 800,
      position: { x: 100, y: 80 },
      source,
      container,
      obstacles: tallComposer,
    });
    expect(frame).toEqual({ x: 100, y: PREVIEW_MINI_PLAYER_EDGE_GAP, width: 602, height: 376 });
  });

  it("fits a default-size player between the find bar and the composer", () => {
    const frame = (position: { x: number; y: number } | null, findBarBottom = 100) =>
      resolvePreviewMiniPlayerFrame({
        width: null,
        position,
        source: { width: 390, height: 844 },
        container,
        obstacles: {
          ...tallComposer,
          detailsCard: { left: 100, right: 988, bottom: findBarBottom },
        },
      });
    expect(frame({ x: 600, y: 300 })).toEqual({ x: 600, y: 100 + gap, width: 128, height: 276 });
    expect(frame(null)).toEqual({ x: 860, y: 100 + gap, width: 128, height: 276 });
    expect(frame({ x: 600, y: 300 }, 300)).toMatchObject({ width: 148, height: 320 });
  });
});

describe("resizePreviewMiniPlayer", () => {
  const start = { x: 300, y: 200, width: 320, height: 200 };

  it("projects corner motion onto the aspect-ratio diagonal", () => {
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "southeast",
        delta: { x: 20, y: 100 },
        source,
        container,
      }),
    ).toEqual({ x: 300, y: 200, width: 379, height: 237 });
  });

  it("stops at the container edge in the drag direction", () => {
    expect(
      resizePreviewMiniPlayer({
        start: { x: 600, y: 12, width: 320, height: 200 },
        direction: "east",
        delta: { x: 500, y: 0 },
        source,
        container,
      }),
    ).toEqual({ x: 600, y: 12, width: 388, height: 243 });
  });
  it("resizes an inset against the current pane and leaves room for the composer", () => {
    expect(
      resizePreviewMiniPlayer({
        start: { x: 168, y: gap, width: 320, height: 200 },
        direction: "west",
        delta: { x: -500, y: 0 },
        source,
        container,
        obstacles: {
          composer: { left: 0, right: container.width, height: 300 },
          detailsCard: null,
        },
        anchorTopRight: true,
      }),
    ).toEqual({ x: 386, y: gap, width: 602, height: 376 });
  });
});

describe("clampPreviewMiniPlayerPosition", () => {
  it("slides sideways past the composer when that is the shorter move", () => {
    expect(
      clampPreviewMiniPlayerPosition(
        { x: 850, y: 500 },
        container,
        { width: 60, height: 150 },
        obstacles,
      ),
    ).toEqual({ x: composer.right + gap, y: 500 });
  });
});

describe("freeform floating preview resizing", () => {
  it("moves the north-west corner while preserving the opposite corner", () => {
    expect(
      resizeFloatingPreviewFrame({
        start: { x: 200, y: 200, width: 500, height: 300 },
        direction: "northwest",
        delta: { x: -100, y: -100 },
        container,
      }),
    ).toEqual({ x: 100, y: 100, width: 600, height: 400 });
  });
  it("keeps resize handles inside the window and enforces the minimum", () => {
    const start = { x: 200, y: 200, width: 500, height: 300 };
    expect(
      resizeFloatingPreviewFrame({
        start,
        direction: "northwest",
        delta: { x: 1000, y: 1000 },
        container,
      }),
    ).toEqual({ x: 460, y: 350, width: 240, height: 150 });
    expect(
      resizeFloatingPreviewFrame({
        start,
        direction: "southeast",
        delta: { x: 1000, y: 1000 },
        container,
      }),
    ).toEqual({ x: 200, y: 200, width: 788, height: 488 });
  });
});
