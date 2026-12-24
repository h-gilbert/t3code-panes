import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { useThreadPreviewState } from "../../previewStateStore";
import { Dialog, DialogPopup } from "../ui/dialog";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { useGT } from "gt-react";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "inlineSize"
  | "maximized"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
  | "widthStorageKey"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string | undefined;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

/**
 * The fork disables the tool sidebar; thread tools render in a centered overlay
 * dialog. Resize drag width and browser preview session state live here rather
 * than in ChatView so frequent updates stay localized to the panel.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const gt = useGT();
  const {
    threadRef,
    sheet: _sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs: _sheetAnimationDurationMs,
    onCloseSheet,
    maximized: _maximized,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  const previewState = useThreadPreviewState(threadRef);
  const resolvePreviewRuntimeTabId = (tabId: string) =>
    previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  return (
    <Dialog
      open={tabs.open === true}
      onOpenChange={(open) => {
        if (!open) onCloseSheet();
      }}
    >
      <DialogPopup
        aria-label={gt`Thread tools`}
        showCloseButton={false}
        bottomStickOnMobile={false}
        keepMounted
        className="h-[85dvh] w-[90vw] max-w-6xl overflow-hidden"
      >
        <RightPanelTabs
          {...tabs}
          mode="sheet"
          inlineSize={inlineSize}
          previewSessions={previewState.sessions}
          desktopByTabId={previewState.desktopByTabId}
          previewRuntimeTabId={resolvePreviewRuntimeTabId}
        />
      </DialogPopup>
    </Dialog>
  );
}
