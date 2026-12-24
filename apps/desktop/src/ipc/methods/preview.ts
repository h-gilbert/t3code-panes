import * as RemoteBrowserTransfer from "../../preview/RemoteBrowserTransfer.ts";
import * as DesktopBrowserCaptureHost from "../../window/DesktopBrowserCaptureHost.ts";
import * as Stream from "effect/Stream";
// oxlint-disable effecttsgo/node-builtin-import -- Preserve synchronous browser partition hashing at the Electron boundary.
import {
  PreviewAutomationSnapshot,
  PreviewAutomationInputResult,
} from "@t3tools/contracts/previewAutomation";
import {
  BrowserImportResult,
  BrowserImportSource,
  DesktopPreviewImportCookiesInputSchema,
} from "@t3tools/contracts/browserImport";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  INCOGNITO_BROWSER_PROFILE_ID,
} from "@t3tools/contracts/browserProfile";
import {
  DesktopPreviewAnnotationSendEnabledInputSchema,
  DesktopPreviewAnnotationThemeInputSchema,
  DesktopPreviewAnnotationVoiceStateSchema,
  DesktopPreviewPickElementInputSchema,
  DesktopPreviewArtifactInputSchema,
  DesktopPreviewAutomationClickInputSchema,
  DesktopPreviewAutomationDownloadInputSchema,
  DesktopPreviewAutomationUploadInputSchema,
  DesktopPreviewDownloadedFileSchema,
  DesktopPreviewAutomationEvaluateInputSchema,
  DesktopPreviewAutomationPressInputSchema,
  DesktopPreviewAutomationScrollInputSchema,
  DesktopPreviewAutomationStatusSchema,
  DesktopPreviewAutomationTypeInputSchema,
  DesktopPreviewAutomationWaitForInputSchema,
  DesktopPreviewConfigInputSchema,
  DesktopPreviewFindInPageInputSchema,
  DesktopPreviewNavigateInputSchema,
  DesktopPreviewRecordingArtifactSchema,
  DesktopPreviewReadArtifactInputSchema,
  DesktopPreviewRecordingSaveInputSchema,
  DesktopPreviewRegisterWebviewInputSchema,
  DesktopPreviewScreenshotArtifactSchema,
  DesktopPreviewSetAudioMutedInputSchema,
  DesktopPreviewSetShownInputSchema,
  DesktopPreviewSetCaptureDrawnInputSchema,
  DesktopPreviewSetColorSchemeInputSchema,
  DesktopPreviewSetZoomFactorInputSchema,
  DesktopPreviewClearDataInputSchema,
  DesktopPreviewCreateTabInputSchema,
  DesktopPreviewAutomationRelayInputSchema,
  DesktopPreviewAutomationRelayResponseInputSchema,
  DesktopPreviewTabInputSchema,
  DesktopBrowserAutofillInputSchema,
  DesktopBrowserAutofillResultSchema,
  DesktopBrowserCredentialSaveInputSchema,
  DesktopBrowserCredentialSummarySchema,
  DesktopPreviewTunnelAccessResolutionInputSchema,
  DesktopPortForwardInputSchema,
  DesktopPortForwardSchema,
  DesktopSharesLoopbackInputSchema,
  DesktopPreviewWebviewConfigSchema,
  PreviewAnnotationSubmissionResultSchema,
  DesktopPreviewSyncCaptureHostInput,
  DesktopRemoteBrowserConnectInput,
  DesktopRemoteBrowserFetchCommandInput,
} from "@t3tools/contracts/ipc";
import { PreviewForwardedShortcut, MAX_KEYBINDINGS_COUNT } from "@t3tools/contracts/keybindings";
import { PreviewCaptureFailure } from "@t3tools/contracts/previewCapture";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as Option from "effect/Option";
import * as NodeURL from "node:url";
import { webContents } from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as BrowserImport from "../../preview/BrowserImport/BrowserImport.ts";
import * as LoopbackTunnel from "../../preview/LoopbackTunnel.ts";
import * as PreviewManager from "../../preview/Manager.ts";
import { normalizeCaptureFailure } from "../../preview/captureErrors.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import { PREVIEW_WEBVIEW_PREFERENCES } from "../../preview/WebviewPreferences.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const installPreviewEventForwarding = Effect.fn(
  "desktop.ipc.preview.installEventForwarding",
)(function* () {
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const manager = yield* PreviewManager.PreviewManager;
  const remoteTransfer = yield* RemoteBrowserTransfer.RemoteBrowserTransfer;
  yield* remoteTransfer.errors.pipe(
    Stream.runForEach(({ environmentId, ownerWebContentsId }) =>
      Effect.sync(() => {
        if (ownerWebContentsId === undefined) return;
        const owner = webContents.fromId(ownerWebContentsId);
        if (owner && !owner.isDestroyed()) {
          owner.send(IpcChannels.PREVIEW_REMOTE_HOST_ERROR_CHANNEL, environmentId);
        }
      }),
    ),
    Effect.forkScoped,
  );
  yield* manager.subscribeStateChanges((tabId, state) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_STATE_CHANGE_CHANNEL, tabId, state),
  );
  yield* manager.subscribeRecordingInputs((event) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_RECORDING_INPUT_CHANNEL, event),
  );
  yield* manager.subscribeFrameRequests((tabId, active) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_FRAME_REQUEST_CHANNEL, tabId, active),
  );
  yield* manager.subscribePointerEvents((event) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_POINTER_EVENT_CHANNEL, event),
  );
  yield* manager.subscribeOpenLinks((event) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_OPEN_LINK_CHANNEL, event),
  );
  yield* manager.subscribeFindResults((event) =>
    electronWindow.sendAll(IpcChannels.PREVIEW_FIND_RESULT_CHANNEL, event),
  );
  const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
  yield* tunnel.subscribeForwards((forwards) =>
    electronWindow.sendAll(IpcChannels.PORT_FORWARD_CHANGE_CHANNEL, forwards),
  );
});

const setForwardedShortcuts = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_FORWARDED_SHORTCUTS_CHANNEL,
  payload: Schema.Array(PreviewForwardedShortcut).check(Schema.isMaxLength(MAX_KEYBINDINGS_COUNT)),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setForwardedShortcuts")(function* (shortcuts) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setForwardedShortcuts(shortcuts);
  }),
});

const watchedRemoteHostOwners = new Set<number>();

export const connectRemoteHost = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_REMOTE_HOST_CONNECT_CHANNEL,
  payload: DesktopRemoteBrowserConnectInput,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.connectRemoteHost")(function* (input, event) {
    const transfer = yield* RemoteBrowserTransfer.RemoteBrowserTransfer;
    const ownerId = event?.sender.id;
    const owner = ownerId === undefined ? undefined : webContents.fromId(ownerId);
    if (owner && !owner.isDestroyed() && !watchedRemoteHostOwners.has(owner.id)) {
      const watchedId = owner.id;
      watchedRemoteHostOwners.add(watchedId);
      const runFork = Effect.runForkWith(yield* Effect.context<never>());
      owner.once("destroyed", () => {
        watchedRemoteHostOwners.delete(watchedId);
        runFork(transfer.disconnectOwner(watchedId));
      });
    }
    yield* transfer.connect({
      ...input,
      ownerWebContentsId: ownerId,
    });
  }),
});
export const disconnectRemoteHost = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_REMOTE_HOST_DISCONNECT_CHANNEL,
  payload: Schema.String,
  result: Schema.Void,
  handler: (environmentId) =>
    Effect.flatMap(RemoteBrowserTransfer.RemoteBrowserTransfer, (transfer) =>
      transfer.disconnect(environmentId),
    ),
});
export const fetchRemoteHostCommand = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_REMOTE_HOST_FETCH_COMMAND_CHANNEL,
  payload: DesktopRemoteBrowserFetchCommandInput,
  result: Schema.Void,
  handler: (input) =>
    Effect.flatMap(RemoteBrowserTransfer.RemoteBrowserTransfer, (transfer) =>
      transfer.fetchCommand(input),
    ),
});
export const syncCaptureHost = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SYNC_CAPTURE_HOST_CHANNEL,
  payload: DesktopPreviewSyncCaptureHostInput,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.syncCaptureHost")(function* ({ ensure, keepAlive }) {
    const captureHost = yield* DesktopBrowserCaptureHost.DesktopBrowserCaptureHost;
    yield* captureHost.setKeepAlive(keepAlive);
    if (ensure) {
      yield* captureHost.ensure;
    }
  }),
});

const createTab = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CREATE_TAB_CHANNEL,
  payload: DesktopPreviewCreateTabInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.createTab")(function* (
    { tabId, zoomFactor, colorScheme, serverTab },
    event,
  ) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.createTab(tabId, { zoomFactor, colorScheme, serverTab }, event?.sender.id);
  }),
});

const closeTab = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CLOSE_TAB_CHANNEL,
  payload: DesktopPreviewTabInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.closeTab")(function* ({ tabId }, event) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.closeTab(tabId, event?.sender.id);
  }),
});

export const getHostWebContentsId = DesktopIpc.makeSyncIpcMethod({
  channel: IpcChannels.PREVIEW_HOST_ID_CHANNEL,
  result: Schema.Number,
  handler: (event) => Effect.succeed(event.sender.id),
});

export class PreviewAutomationRelayError extends Schema.TaggedError<PreviewAutomationRelayError>()(
  "PreviewAutomationRelayError",
  { hostWebContentsId: Schema.Number, reason: Schema.String },
) {
  override get message(): string {
    return `Could not reach the window that owns this browser tab: ${this.reason}`;
  }
}

const claimTab = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CLAIM_TAB_CHANNEL,
  payload: DesktopPreviewTabInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.preview.claimTab")(function* ({ tabId }, event) {
    if (!event) return false;
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.claimTab(tabId, event.sender.id);
  }),
});

const pendingAutomationRelays = new Map<
  string,
  { readonly hostWebContentsId: number; readonly resolve: (response: unknown) => void }
>();

/** Allows for the owner's own host wait and IPC after the request's budget. */
const AUTOMATION_RELAY_GRACE_MS = 5_000;

export const relayAutomation = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_RELAY_CHANNEL,
  payload: DesktopPreviewAutomationRelayInputSchema,
  result: Schema.Unknown,
  handler: Effect.fn("desktop.ipc.preview.relayAutomation")(function* (
    { tabId, environmentId, timeoutMs, request },
    event,
  ) {
    const manager = yield* PreviewManager.PreviewManager;
    const hostWebContentsId = yield* manager.getTabHostWebContentsId(tabId);
    const target = hostWebContentsId === null ? undefined : webContents.fromId(hostWebContentsId);
    if (
      hostWebContentsId === null ||
      !target ||
      target.isDestroyed() ||
      target.id === event?.sender.id
    ) {
      return yield* new PreviewAutomationRelayError({
        hostWebContentsId: hostWebContentsId ?? -1,
        reason: "no other window owns the tab",
      });
    }
    const relayId = NodeCrypto.randomUUID();
    const relayTimeoutMs = timeoutMs + AUTOMATION_RELAY_GRACE_MS;
    return yield* Effect.callback<unknown, PreviewAutomationRelayError>((resume) => {
      const cleanup = () => {
        target.off("destroyed", onDestroyed);
        pendingAutomationRelays.delete(relayId);
      };
      const onDestroyed = () => {
        cleanup();
        resume(
          Effect.fail(
            new PreviewAutomationRelayError({ hostWebContentsId, reason: "the window closed" }),
          ),
        );
      };
      pendingAutomationRelays.set(relayId, {
        hostWebContentsId,
        resolve: (response) => {
          cleanup();
          resume(Effect.succeed(response));
        },
      });
      target.once("destroyed", onDestroyed);
      target.send(IpcChannels.PREVIEW_AUTOMATION_RELAY_REQUEST_CHANNEL, {
        relayId,
        environmentId,
        request,
      });
      return Effect.sync(cleanup);
    }).pipe(
      Effect.timeoutOrElse({
        duration: relayTimeoutMs,
        orElse: () =>
          Effect.fail(
            new PreviewAutomationRelayError({
              hostWebContentsId,
              reason: `no response within ${relayTimeoutMs}ms`,
            }),
          ),
      }),
    );
  }),
});

export const respondToAutomationRelay = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_RELAY_RESPONSE_CHANNEL,
  payload: DesktopPreviewAutomationRelayResponseInputSchema,
  result: Schema.Void,
  handler: ({ relayId, response }, event) =>
    Effect.sync(() => {
      const pending = pendingAutomationRelays.get(relayId);
      // Only the window the request was sent to may answer it.
      if (pending && pending.hostWebContentsId === event?.sender.id) pending.resolve(response);
    }),
});

export const registerWebview = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_REGISTER_WEBVIEW_CHANNEL,
  payload: DesktopPreviewRegisterWebviewInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.registerWebview")(function* ({ tabId, webContentsId }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.registerWebview(tabId, webContentsId);
  }),
});

export const navigate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_NAVIGATE_CHANNEL,
  payload: DesktopPreviewNavigateInputSchema,
  // Void encodes any value as undefined, so retain the download receipt first.
  result: Schema.Union([Schema.Boolean, Schema.Void]),
  handler: Effect.fn("desktop.ipc.preview.navigate")(function* ({ tabId, url, agentDriven }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.navigate(tabId, url, agentDriven);
  }),
});

const findInPage = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_FIND_IN_PAGE_CHANNEL,
  payload: DesktopPreviewFindInPageInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.findInPage")(function* ({
    tabId,
    text,
    forward,
    newSession,
  }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.findInPage(tabId, text, { forward, newSession });
  }),
});

const tabMethod = (
  channel: string,
  name: string,
  invoke: (
    manager: PreviewManager.PreviewManager["Service"],
    tabId: string,
  ) => Effect.Effect<void, PreviewManager.PreviewManagerError>,
) =>
  DesktopIpc.makeIpcMethod({
    channel,
    payload: DesktopPreviewTabInputSchema,
    result: Schema.Void,
    handler: Effect.fn(name)(function* ({ tabId }) {
      const manager = yield* PreviewManager.PreviewManager;
      yield* invoke(manager, tabId);
    }),
  });

const goBack = tabMethod(
  IpcChannels.PREVIEW_GO_BACK_CHANNEL,
  "desktop.ipc.preview.goBack",
  (manager, tabId) => manager.goBack(tabId),
);
const goForward = tabMethod(
  IpcChannels.PREVIEW_GO_FORWARD_CHANNEL,
  "desktop.ipc.preview.goForward",
  (manager, tabId) => manager.goForward(tabId),
);
const refresh = tabMethod(
  IpcChannels.PREVIEW_REFRESH_CHANNEL,
  "desktop.ipc.preview.refresh",
  (manager, tabId) => manager.refresh(tabId),
);
const stopLoading = tabMethod(
  IpcChannels.PREVIEW_STOP_LOADING_CHANNEL,
  "desktop.ipc.preview.stopLoading",
  (manager, tabId) => manager.stopLoading(tabId),
);
const zoomIn = tabMethod(
  IpcChannels.PREVIEW_ZOOM_IN_CHANNEL,
  "desktop.ipc.preview.zoomIn",
  (manager, tabId) => manager.zoomIn(tabId),
);
const zoomOut = tabMethod(
  IpcChannels.PREVIEW_ZOOM_OUT_CHANNEL,
  "desktop.ipc.preview.zoomOut",
  (manager, tabId) => manager.zoomOut(tabId),
);
const resetZoom = tabMethod(
  IpcChannels.PREVIEW_RESET_ZOOM_CHANNEL,
  "desktop.ipc.preview.resetZoom",
  (manager, tabId) => manager.resetZoom(tabId),
);
const hardReload = tabMethod(
  IpcChannels.PREVIEW_HARD_RELOAD_CHANNEL,
  "desktop.ipc.preview.hardReload",
  (manager, tabId) => manager.hardReload(tabId),
);
const stopFindInPage = tabMethod(
  IpcChannels.PREVIEW_STOP_FIND_IN_PAGE_CHANNEL,
  "desktop.ipc.preview.stopFindInPage",
  (manager, tabId) => manager.stopFindInPage(tabId),
);
const setZoomFactor = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_ZOOM_FACTOR_CHANNEL,
  payload: DesktopPreviewSetZoomFactorInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setZoomFactor")(function* ({ tabId, zoomFactor }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setZoomFactor(tabId, zoomFactor);
  }),
});
const setColorScheme = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_COLOR_SCHEME_CHANNEL,
  payload: DesktopPreviewSetColorSchemeInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setColorScheme")(function* ({ tabId, colorScheme }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setColorScheme(tabId, colorScheme);
  }),
});
const setAudioMuted = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_AUDIO_MUTED_CHANNEL,
  payload: DesktopPreviewSetAudioMutedInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setAudioMuted")(function* ({ tabId, audioMuted }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setAudioMuted(tabId, audioMuted);
  }),
});
const setShown = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_SHOWN_CHANNEL,
  payload: DesktopPreviewSetShownInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setShown")(function* ({ tabId, shown }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setShown(tabId, shown);
  }),
});
const setCaptureDrawn = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_CAPTURE_DRAWN_CHANNEL,
  payload: DesktopPreviewSetCaptureDrawnInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setCaptureDrawn")(function* ({ tabId, drawn }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setCaptureDrawn(tabId, drawn);
  }),
});
const openDevTools = tabMethod(
  IpcChannels.PREVIEW_OPEN_DEVTOOLS_CHANNEL,
  "desktop.ipc.preview.openDevTools",
  (manager, tabId) => manager.openDevTools(tabId),
);
const closeDevTools = tabMethod(
  IpcChannels.PREVIEW_CLOSE_DEVTOOLS_CHANNEL,
  "desktop.ipc.preview.closeDevTools",
  (manager, tabId) => manager.closeDevTools(tabId),
);
const cancelPickElement = tabMethod(
  IpcChannels.PREVIEW_CANCEL_PICK_ELEMENT_CHANNEL,
  "desktop.ipc.preview.cancelPickElement",
  (manager, tabId) => manager.cancelPickElement(tabId),
);
export const startRecording = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_RECORDING_START_CHANNEL,
  payload: DesktopPreviewTabInputSchema,
  // Void encodes any value as undefined, so the tagged failure must be tried first.
  result: Schema.Union([PreviewCaptureFailure, Schema.Void]),
  handler: Effect.fn("desktop.ipc.preview.startRecording")(function* ({ tabId }) {
    const manager = yield* PreviewManager.PreviewManager;
    const store = yield* DesktopClientSettings.DesktopClientSettings;
    const settings = yield* store.get;
    const options = Option.map(settings, (value) => ({
      showKeyPresses: value.browserRecordingShowKeyPresses,
      showMousePresses: value.browserRecordingShowMousePresses,
    }));
    return yield* manager
      .startRecording(tabId, Option.getOrUndefined(options))
      .pipe(
        Effect.catch((error) => Effect.succeed(normalizeCaptureFailure(error, "recording-start"))),
      );
  }),
});
const stopRecording = tabMethod(
  IpcChannels.PREVIEW_RECORDING_STOP_CHANNEL,
  "desktop.ipc.preview.stopRecording",
  (manager, tabId) => manager.stopRecording(tabId),
);
const openPictureInPicture = tabMethod(
  IpcChannels.PREVIEW_PICTURE_IN_PICTURE_OPEN_CHANNEL,
  "desktop.ipc.preview.openPictureInPicture",
  (manager, tabId) => manager.openPictureInPicture(tabId),
);
const closePictureInPicture = tabMethod(
  IpcChannels.PREVIEW_PICTURE_IN_PICTURE_CLOSE_CHANNEL,
  "desktop.ipc.preview.closePictureInPicture",
  (manager, tabId) => manager.closePictureInPicture(tabId),
);

const clearCookies = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CLEAR_COOKIES_CHANNEL,
  payload: DesktopPreviewClearDataInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.clearCookies")(function* ({
    environmentId,
    profileId,
    browserScope,
  }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.clearCookies(
      yield* resolveClearPartitions(manager, environmentId, profileId, browserScope),
    );
  }),
});

const clearCache = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CLEAR_CACHE_CHANNEL,
  payload: DesktopPreviewClearDataInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.clearCache")(function* ({
    environmentId,
    profileId,
    browserScope,
  }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.clearCache(
      yield* resolveClearPartitions(manager, environmentId, profileId, browserScope),
    );
  }),
});

const listBrowserCredentials = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CREDENTIALS_LIST_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopBrowserCredentialSummarySchema),
  handler: Effect.fn("desktop.ipc.preview.credentials.list")(function* () {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.listBrowserCredentials;
  }),
});

const saveBrowserCredential = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CREDENTIALS_SAVE_CHANNEL,
  payload: DesktopBrowserCredentialSaveInputSchema,
  result: DesktopBrowserCredentialSummarySchema,
  handler: Effect.fn("desktop.ipc.preview.credentials.save")(function* (input) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.saveBrowserCredential(input);
  }),
});

const deleteBrowserCredential = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CREDENTIALS_DELETE_CHANNEL,
  payload: Schema.Struct({ id: Schema.String }),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.credentials.delete")(function* ({ id }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.deleteBrowserCredential(id);
  }),
});

const autofillBrowserCredential = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CREDENTIALS_AUTOFILL_CHANNEL,
  payload: DesktopBrowserAutofillInputSchema,
  result: DesktopBrowserAutofillResultSchema,
  handler: Effect.fn("desktop.ipc.preview.credentials.autofill")(function* (input) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationAutofill(input.tabId, {
      environmentId: input.environmentId,
      profile: input.profile,
      ...(input.profileId === undefined ? {} : { profileId: input.profileId }),
      ...(input.username === undefined ? {} : { username: input.username }),
    });
  }),
});

/** Keep the default profile's bare environment id so existing logins retain their partition. */
export function resolvePartitionScope(
  environmentId: string,
  profileId: string | undefined,
  browserScope?: string,
): {
  readonly scope: string;
  readonly persistent: boolean;
  readonly namespace?: "profile";
} {
  if (browserScope) {
    return {
      scope: `${environmentId}/${browserScope}`,
      persistent: !browserScope.startsWith("ephemeral:"),
    };
  }
  if (profileId === undefined || profileId === DEFAULT_BROWSER_PROFILE_ID) {
    return { scope: environmentId, persistent: true };
  }
  // JSON framing preserves lone UTF-16 surrogates; URI encoding throws and replacement would collide.
  return {
    scope: JSON.stringify([environmentId, profileId]),
    persistent: profileId !== INCOGNITO_BROWSER_PROFILE_ID,
    namespace: "profile" as const,
  };
}

/** Omitting a profile clears every partition; a named profile clears only its own partition. */
const resolveClearPartitions = Effect.fn("desktop.ipc.preview.resolveClearPartitions")(function* (
  manager: PreviewManager.PreviewManager["Service"],
  environmentId: string,
  profileId: string | undefined,
  browserScope?: string,
) {
  if (profileId === undefined && !browserScope) return undefined;
  const { scope, persistent, namespace } = resolvePartitionScope(
    environmentId,
    profileId,
    browserScope,
  );
  // Loading the session is what puts the partition in the map the clear walks.
  // Deriving the partition string alone leaves nothing to match, so clearing a
  // profile with no tab open this run — after a restart, or when deleting a
  // profile — would report success and delete nothing.
  yield* manager.getBrowserSession(scope, persistent, namespace);
  return [yield* manager.getBrowserPartition(scope, persistent, namespace)];
});

const getPreviewConfig = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_GET_CONFIG_CHANNEL,
  payload: DesktopPreviewConfigInputSchema,
  result: DesktopPreviewWebviewConfigSchema,
  handler: Effect.fn("desktop.ipc.preview.getConfig")(function* ({
    environmentId,
    profileId,
    browserScope,
    tunnelLoopback,
  }) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    const manager = yield* PreviewManager.PreviewManager;
    const { scope, persistent, namespace } = resolvePartitionScope(
      environmentId,
      profileId,
      browserScope,
    );
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    // Install the preview permission handlers before a guest can attach.
    const session = yield* manager.getBrowserSession(scope, persistent, namespace);
    // Routed before the renderer learns the partition, so no guest loads loopback directly.
    yield* tunnel.route({ environmentId, session, tunnelled: tunnelLoopback === true });
    return {
      partition: yield* manager.getBrowserPartition(scope, persistent, namespace),
      webPreferences: PREVIEW_WEBVIEW_PREFERENCES,
      preloadUrl: NodeURL.pathToFileURL(environment.previewPickPreloadPath).href,
    };
  }),
});

const resolveTunnelAccess = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_TUNNEL_ACCESS_RESOLVE_CHANNEL,
  payload: DesktopPreviewTunnelAccessResolutionInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.resolveTunnelAccess")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    yield* tunnel.resolveAccess(input);
  }),
});

const forwardPort = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_START_CHANNEL,
  payload: DesktopPortForwardInputSchema,
  result: DesktopPortForwardSchema,
  handler: Effect.fn("desktop.ipc.preview.forwardPort")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.forward(input);
  }),
});

const stopPortForward = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_STOP_CHANNEL,
  payload: DesktopPortForwardInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.stopPortForward")(function* (input) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    yield* tunnel.stopForward(input);
  }),
});

const listPortForwards = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_LIST_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopPortForwardSchema),
  handler: Effect.fn("desktop.ipc.preview.listPortForwards")(function* () {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.forwards;
  }),
});

const sharesLoopback = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PORT_FORWARD_SHARES_LOOPBACK_CHANNEL,
  payload: DesktopSharesLoopbackInputSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.preview.sharesLoopback")(function* ({ environmentId }) {
    const tunnel = yield* LoopbackTunnel.LoopbackTunnel;
    return yield* tunnel.sharesLoopback(environmentId);
  }),
});

export const listBrowserImportSources = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_IMPORT_SOURCES_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(BrowserImportSource),
  handler: Effect.fn("desktop.ipc.preview.listBrowserImportSources")(function* () {
    const browserImport = yield* BrowserImport.BrowserImport;
    return yield* browserImport.listSources;
  }),
});

export const importBrowserCookies = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_IMPORT_COOKIES_CHANNEL,
  payload: DesktopPreviewImportCookiesInputSchema,
  result: BrowserImportResult,
  handler: Effect.fn("desktop.ipc.preview.importBrowserCookies")(function* ({
    environmentId,
    ...importInput
  }) {
    const browserImport = yield* BrowserImport.BrowserImport;
    const { scope, persistent, namespace } = resolvePartitionScope(
      environmentId,
      importInput.targetProfileId,
    );
    return yield* browserImport.importCookies({
      input: importInput,
      scope,
      persistent,
      ...(namespace === undefined ? {} : { namespace }),
    });
  }),
});

const setAnnotationTheme = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_ANNOTATION_THEME_CHANNEL,
  payload: DesktopPreviewAnnotationThemeInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setAnnotationTheme")(function* ({ theme }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setAnnotationTheme(theme);
  }),
});

const pickElement = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_PICK_ELEMENT_CHANNEL,
  payload: DesktopPreviewPickElementInputSchema,
  result: Schema.NullOr(PreviewAnnotationSubmissionResultSchema),
  handler: Effect.fn("desktop.ipc.preview.pickElement")(function* ({ tabId, voice }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.pickElement(tabId, voice);
  }),
});

const updateAnnotationVoice = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_ANNOTATION_VOICE_STATE_CHANNEL,
  payload: DesktopPreviewAnnotationVoiceStateSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.updateAnnotationVoice")(function* (state) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.updateAnnotationVoice(state);
  }),
});

const setAnnotationSendEnabled = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_SET_ANNOTATION_SEND_ENABLED_CHANNEL,
  payload: DesktopPreviewAnnotationSendEnabledInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.setAnnotationSendEnabled")(function* ({
    tabId,
    enabled,
  }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.setAnnotationSendEnabled(tabId, enabled);
  }),
});

export const captureScreenshot = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_CAPTURE_SCREENSHOT_CHANNEL,
  payload: DesktopPreviewTabInputSchema,
  result: Schema.Union([DesktopPreviewScreenshotArtifactSchema, PreviewCaptureFailure]),
  handler: Effect.fn("desktop.ipc.preview.captureScreenshot")(function* ({ tabId }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager
      .captureScreenshot(tabId)
      .pipe(Effect.catch((error) => Effect.succeed(normalizeCaptureFailure(error, "screenshot"))));
  }),
});

const revealArtifact = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_REVEAL_ARTIFACT_CHANNEL,
  payload: DesktopPreviewArtifactInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.revealArtifact")(function* ({ path }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.revealArtifact(path);
  }),
});

const copyArtifactToClipboard = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_COPY_ARTIFACT_CHANNEL,
  payload: DesktopPreviewArtifactInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.copyArtifactToClipboard")(function* ({ path }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.copyArtifactToClipboard(path);
  }),
});

export const automationStatus = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_STATUS_CHANNEL,
  payload: DesktopPreviewTabInputSchema,
  result: DesktopPreviewAutomationStatusSchema,
  handler: Effect.fn("desktop.ipc.preview.automationStatus")(function* ({ tabId }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationStatus(tabId);
  }),
});

const automationSnapshot = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_SNAPSHOT_CHANNEL,
  payload: Schema.Struct({
    ...DesktopPreviewTabInputSchema.fields,
    includeImage: Schema.optional(Schema.Boolean),
  }),
  result: PreviewAutomationSnapshot,
  handler: Effect.fn("desktop.ipc.preview.automationSnapshot")(function* ({ tabId, includeImage }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationSnapshot(tabId, includeImage);
  }),
});

const automationClick = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_CLICK_CHANNEL,
  payload: DesktopPreviewAutomationClickInputSchema,
  result: PreviewAutomationInputResult,
  handler: Effect.fn("desktop.ipc.preview.automationClick")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationClick(tabId, input);
  }),
});

const automationType = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_TYPE_CHANNEL,
  payload: DesktopPreviewAutomationTypeInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.automationType")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.automationType(tabId, input);
  }),
});

const automationPress = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_PRESS_CHANNEL,
  payload: DesktopPreviewAutomationPressInputSchema,
  result: PreviewAutomationInputResult,
  handler: Effect.fn("desktop.ipc.preview.automationPress")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationPress(tabId, input);
  }),
});

const automationScroll = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_SCROLL_CHANNEL,
  payload: DesktopPreviewAutomationScrollInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.automationScroll")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.automationScroll(tabId, input);
  }),
});

const automationEvaluate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_EVALUATE_CHANNEL,
  payload: DesktopPreviewAutomationEvaluateInputSchema,
  result: Schema.Unknown,
  handler: Effect.fn("desktop.ipc.preview.automationEvaluate")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationEvaluate(tabId, input);
  }),
});

const automationWaitFor = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_WAIT_FOR_CHANNEL,
  payload: DesktopPreviewAutomationWaitForInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.preview.automationWaitFor")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.automationWaitFor(tabId, input);
  }),
});

const automationUpload = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_UPLOAD_CHANNEL,
  payload: DesktopPreviewAutomationUploadInputSchema,
  result: Schema.Array(Schema.String),
  handler: Effect.fn("desktop.ipc.preview.automationUpload")(function* ({ tabId, input }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationUpload(tabId, input);
  }),
});

const automationDownload = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_AUTOMATION_DOWNLOAD_CHANNEL,
  payload: DesktopPreviewAutomationDownloadInputSchema,
  result: DesktopPreviewDownloadedFileSchema,
  handler: Effect.fn("desktop.ipc.preview.automationDownload")(function* ({ tabId, timeoutMs }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.automationDownload(tabId, timeoutMs);
  }),
});

const readArtifact = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_READ_ARTIFACT_CHANNEL,
  payload: DesktopPreviewReadArtifactInputSchema,
  result: Schema.Uint8Array,
  handler: Effect.fn("desktop.ipc.preview.readArtifact")(function* ({ artifactId, maxBytes }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.readArtifact(artifactId, maxBytes);
  }),
});

const saveRecording = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_RECORDING_SAVE_CHANNEL,
  payload: DesktopPreviewRecordingSaveInputSchema,
  result: DesktopPreviewRecordingArtifactSchema,
  handler: Effect.fn("desktop.ipc.preview.saveRecording")(function* ({ tabId, mimeType, data }) {
    const manager = yield* PreviewManager.PreviewManager;
    return yield* manager.saveRecording(tabId, mimeType, data);
  }),
});

export const methods = [
  setForwardedShortcuts,
  updateAnnotationVoice,
  createTab,
  closeTab,
  claimTab,
  registerWebview,
  navigate,
  goBack,
  goForward,
  refresh,
  stopLoading,
  zoomIn,
  zoomOut,
  resetZoom,
  hardReload,
  findInPage,
  stopFindInPage,
  setColorScheme,
  setZoomFactor,
  setAudioMuted,
  setShown,
  setCaptureDrawn,
  openDevTools,
  closeDevTools,
  clearCookies,
  clearCache,
  getPreviewConfig,
  listBrowserCredentials,
  saveBrowserCredential,
  deleteBrowserCredential,
  autofillBrowserCredential,
  resolveTunnelAccess,
  forwardPort,
  stopPortForward,
  listPortForwards,
  sharesLoopback,
  setAnnotationTheme,
  setAnnotationSendEnabled,
  pickElement,
  cancelPickElement,
  captureScreenshot,
  revealArtifact,
  copyArtifactToClipboard,
  readArtifact,
  openPictureInPicture,
  closePictureInPicture,
  automationStatus,
  automationSnapshot,
  automationClick,
  automationType,
  automationPress,
  automationScroll,
  automationEvaluate,
  automationWaitFor,
  automationUpload,
  automationDownload,
  startRecording,
  stopRecording,
  saveRecording,
] as const;
