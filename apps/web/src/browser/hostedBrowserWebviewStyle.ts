import type { BrowserSurfaceRect } from "./browserSurfaceStore";

export interface HostedBrowserWebviewSize {
  readonly width: number;
  readonly height: number;
}

export interface HostedBrowserWebviewWrapperStyle {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly zIndex: number;
  readonly pointerEvents: "auto" | "none";
  readonly borderRadius?: number;
  readonly visibility?: "hidden" | "visible";
  readonly opacity?: number;
  readonly transform?: string;
  readonly transformOrigin?: string;
}

export const HIDDEN_BROWSER_WEBVIEW_OFFSET = -100_000;
// Translucent themes show the parked guest through the app; 0 would let the compositor skip it and stall captures.
const PARKED_BROWSER_WEBVIEW_OPACITY = 0.01;

export function resolveHostedBrowserWebviewWrapperStyle(input: {
  readonly active: boolean;
  readonly renderingActive: boolean;
  readonly keepPaintableWhenInactive?: boolean;
  readonly cornerRadius?: number;
  readonly zIndex?: number;
  readonly rect: BrowserSurfaceRect | null;
  readonly hiddenSize: HostedBrowserWebviewSize;
  /** The host window's CSS viewport; a capture-active guest is drawn only where it overlaps. */
  readonly windowSize?: HostedBrowserWebviewSize;
}): HostedBrowserWebviewWrapperStyle {
  const {
    active,
    cornerRadius = 0,
    hiddenSize,
    keepPaintableWhenInactive = false,
    rect,
    renderingActive,
    windowSize,
    zIndex = 30,
  } = input;
  if (active && rect) {
    return {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
      zIndex,
      pointerEvents: "auto",
      ...(cornerRadius > 0 ? { borderRadius: cornerRadius } : {}),
    };
  }

  if (renderingActive) {
    // Electron stops compositing offscreen guests; keep capture-active guests inside the viewport behind the app.
    // A guest larger than the window is shrunk to fit: it still lays out and captures at full size.
    const scale = windowSize
      ? Math.min(1, windowSize.width / hiddenSize.width, windowSize.height / hiddenSize.height)
      : 1;
    return {
      left: 0,
      top: 0,
      width: hiddenSize.width,
      height: hiddenSize.height,
      zIndex: -1,
      pointerEvents: "none",
      visibility: "visible",
      ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: "0 0" } : {}),
      opacity: PARKED_BROWSER_WEBVIEW_OPACITY,
    };
  }

  return {
    left: HIDDEN_BROWSER_WEBVIEW_OFFSET,
    top: HIDDEN_BROWSER_WEBVIEW_OFFSET,
    width: hiddenSize.width,
    height: hiddenSize.height,
    zIndex: -1,
    pointerEvents: "none",
    visibility: keepPaintableWhenInactive ? "visible" : "hidden",
  };
}
