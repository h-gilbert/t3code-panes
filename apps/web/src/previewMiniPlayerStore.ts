import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DevicePlatform } from "@t3tools/contracts/device";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

export interface PreviewMiniPlayerPosition {
  readonly x: number;
  readonly y: number;
}

export interface PreviewMiniPlayerSize {
  readonly width: number;
  readonly height: number;
}

export type PreviewMiniPlayerSource =
  | {
      readonly kind: "browser";
      readonly tabId: string;
      /** A side chat's tab floating over the chat whose panel hosts that side chat. */
      readonly threadId?: ThreadId;
    }
  | {
      readonly kind: "device";
      readonly hostId: string;
      readonly deviceId: string;
      readonly platform: DevicePlatform;
      readonly name: string;
    };

export interface PreviewMiniPlayerState {
  readonly source: PreviewMiniPlayerSource;
  readonly width: number | null;
  readonly position: PreviewMiniPlayerPosition | null;
  readonly size: PreviewMiniPlayerSize | null;
  /** Fills the window instead of floating; position/size are kept for restore. */
  readonly maximized: boolean;
  readonly floating: boolean;
  readonly lastInteraction: "drag" | "resize";
}

interface PreviewMiniPlayerStoreState {
  readonly frontThreadKey: string | null;
  readonly bringToFront: (ref: ScopedThreadRef) => void;
  readonly byThreadKey: Record<string, PreviewMiniPlayerState>;
  readonly open: (ref: ScopedThreadRef, source: PreviewMiniPlayerSource | string) => void;
  readonly close: (ref: ScopedThreadRef) => void;
  readonly move: (ref: ScopedThreadRef, tabId: string, position: PreviewMiniPlayerPosition) => void;
  readonly setMaximized: (ref: ScopedThreadRef, tabId: string, maximized: boolean) => void;
  readonly setFloating: (ref: ScopedThreadRef, tabId: string, floating: boolean) => void;
  readonly resize: (
    ref: ScopedThreadRef,
    tabId: string,
    size: PreviewMiniPlayerSize | number,
    position?: PreviewMiniPlayerPosition,
  ) => void;
  readonly removeThread: (ref: ScopedThreadRef) => void;
}

export function previewMiniPlayerSourceKey(source: PreviewMiniPlayerSource): string {
  return source.kind === "browser"
    ? `browser:${source.tabId}`
    : `device:${encodeURIComponent(source.hostId)}:${encodeURIComponent(source.deviceId)}`;
}

export const browserMiniPlayerSource = (
  tabId: string,
  threadId?: ThreadId,
): PreviewMiniPlayerSource => ({
  kind: "browser",
  tabId,
  ...(threadId === undefined ? {} : { threadId }),
});

function matchesSource(source: PreviewMiniPlayerSource, key: string): boolean {
  return (
    previewMiniPlayerSourceKey(source) === key ||
    (source.kind === "browser" && source.tabId === key)
  );
}

/** The thread whose preview state backs a floating source shown over `ref`'s chat. */
export function previewMiniPlayerSourceThreadRef(
  ref: ScopedThreadRef,
  source: PreviewMiniPlayerSource,
): ScopedThreadRef {
  return source.kind === "browser" && source.threadId !== undefined
    ? scopeThreadRef(ref.environmentId, source.threadId)
    : ref;
}

export const usePreviewMiniPlayerStore = create<PreviewMiniPlayerStoreState>()((set) => ({
  byThreadKey: {},
  frontThreadKey: null,
  bringToFront: (ref) => set({ frontThreadKey: scopedThreadKey(ref) }),
  open: (ref, input) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      const current = state.byThreadKey[threadKey];
      const source = typeof input === "string" ? browserMiniPlayerSource(input) : input;
      if (
        current &&
        previewMiniPlayerSourceKey(current.source) === previewMiniPlayerSourceKey(source)
      )
        return state;
      const sameKind = current?.source.kind === source.kind;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [threadKey]: {
            source,
            width: sameKind ? current.width : null,
            position: sameKind ? current.position : null,
            size: sameKind ? current.size : null,
            maximized: sameKind ? current.maximized : false,
            floating: sameKind ? current.floating : false,
            lastInteraction: sameKind ? current.lastInteraction : "drag",
          },
        },
      };
    }),
  close: (ref) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      if (!(threadKey in state.byThreadKey)) return state;
      const { [threadKey]: _closed, ...byThreadKey } = state.byThreadKey;
      return { byThreadKey };
    }),
  setMaximized: (ref, tabId, maximized) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      const current = state.byThreadKey[threadKey];
      if (!current || !matchesSource(current.source, tabId) || current.maximized === maximized)
        return state;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [threadKey]: { ...current, maximized },
        },
      };
    }),
  setFloating: (ref, tabId, floating) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      const current = state.byThreadKey[threadKey];
      if (!current || !matchesSource(current.source, tabId) || current.floating === floating)
        return state;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [threadKey]: { ...current, floating },
        },
      };
    }),
  move: (ref, tabId, position) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      const current = state.byThreadKey[threadKey];
      if (!current || !matchesSource(current.source, tabId)) return state;
      if (
        current.position?.x === position.x &&
        current.position.y === position.y &&
        current.lastInteraction === "drag"
      )
        return state;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [threadKey]: { ...current, position, lastInteraction: "drag" },
        },
      };
    }),
  resize: (ref, tabId, size, position) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      const current = state.byThreadKey[threadKey];
      if (!current || !matchesSource(current.source, tabId)) return state;
      if (typeof size === "number") {
        if (
          current.width === size &&
          current.lastInteraction === "resize" &&
          (!position || (current.position?.x === position.x && current.position.y === position.y))
        )
          return state;
        return {
          byThreadKey: {
            ...state.byThreadKey,
            [threadKey]: {
              ...current,
              width: size,
              position: position ?? current.position,
              lastInteraction: "resize",
            },
          },
        };
      }
      if (current.size?.width === size.width && current.size.height === size.height) return state;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [threadKey]: { ...current, size, lastInteraction: "resize" },
        },
      };
    }),
  removeThread: (ref) =>
    set((state) => {
      const threadKey = scopedThreadKey(ref);
      if (!(threadKey in state.byThreadKey)) return state;
      const { [threadKey]: _removed, ...byThreadKey } = state.byThreadKey;
      return { byThreadKey };
    }),
}));

export function selectThreadPreviewMiniPlayer(
  byThreadKey: Record<string, PreviewMiniPlayerState>,
  ref: ScopedThreadRef | null | undefined,
): PreviewMiniPlayerState | null {
  if (!ref) return null;
  return byThreadKey[scopedThreadKey(ref)] ?? null;
}
