import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { closeThreadDevTools } from "../browser/desktopTabLifetime";
import {
  floatPanelSurfaceOnClose,
  panelSurfaceMiniPlayerSource,
} from "../components/preview/agentOpenedPreviews";
import { showBrowserInset } from "../components/preview/showBrowserInset";
import { getClientSettings } from "../hooks/useSettings";
import { readThreadPreviewState } from "../previewStateStore";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { readLoadedDeviceState } from "../state/device";

/**
 * Closes the thread's panel and its tabs' DevTools, keeping the browser or device that
 * `activeSurface` shows in its pane.
 */
export function closeRightPanel(
  threadRef: ScopedThreadRef,
  activeSurface: RightPanelSurface | null,
): void {
  if (activeSurface?.kind === "preview" && activeSurface.resourceId) {
    showBrowserInset(threadRef, activeSurface.resourceId);
  } else {
    const source = panelSurfaceMiniPlayerSource(activeSurface);
    if (source) {
      floatPanelSurfaceOnClose(threadRef, source, {
        autoShowFloatingPreview: getClientSettings().browserAutoShowFloatingPreview,
        previewState: readThreadPreviewState(threadRef),
        deviceState:
          source.kind === "device" ? readLoadedDeviceState(threadRef.environmentId) : null,
      });
    }
  }
  closeThreadDevTools(threadRef);
  const panels = useRightPanelStore.getState();
  panels.setMaximized(threadRef, false);
  panels.close(threadRef);
}
