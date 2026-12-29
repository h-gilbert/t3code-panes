// oxlint-disable effecttsgo/node-builtin-import -- Transfer bearer tokens use native cryptographic random bytes.
import * as NodeCrypto from "node:crypto";
import { safeFileNameSegment } from "@t3tools/shared/fileNameSegment";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { PreviewTabId } from "@t3tools/contracts/preview";
import {
  PREVIEW_RECORDING_STOP_TIMEOUT_MS,
  PreviewAutomationFileTooLargeError,
  PreviewAutomationFileTransferError,
  PreviewAutomationFileUnreadableError,
  PreviewAutomationRecordingTransferError,
  PreviewAutomationRecordingDesktopUpdateRequiredError,
  type PreviewAutomationAutofillResult,
  type PreviewAutomationCloseResult,
  type PreviewAutomationDownloadInput,
  type PreviewAutomationUploadFile,
  type PreviewAutomationUploadInput,
  type PreviewAutomationUploadResult,
  PreviewAutomationActInputs,
  type PreviewAutomationOperation,
  type PreviewAutomationOpenInput,
  PreviewAutomationRecordingArtifact,
  type PreviewAutomationRecordingStatus,
  type PreviewAutomationResizeResult,
  type PreviewAutomationSetColorSchemeResult,
  type PreviewAutomationSnapshot,
  type PreviewAutomationSnapshotMetadata,
  type PreviewAutomationStatus,
  PREVIEW_FILE_TRANSFER_TIMEOUT_MS,
  PREVIEW_UPLOAD_MAX_FILE_BYTES,
  PREVIEW_UPLOAD_TIMEOUT_MS,
} from "@t3tools/contracts/previewAutomation";
import type { ToolActivityIcon } from "@t3tools/contracts/providerRuntime";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseAttachmentUuid,
  parseAttachmentFileExtension,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  toSafeThreadAttachmentSegment,
} from "../../../attachmentStore.ts";
import { issueStagedAttachmentUrl } from "../../../assets/AssetAccess.ts";
import { resolveAttachmentRelativePath } from "../../../attachmentPaths.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { PreviewSnapshotToolkit, PreviewStandardToolkit, PreviewToolkit } from "./tools.ts";

/** Whether a preview the agent
 * said nothing about surfaces is the user's `browserAutoShowFloatingPreview`
 * preference, which is desktop-local and unreadable from here — filling in
 * `true` would silently override it for every `preview_open`.
 */
export function normalizePreviewOpenInput(
  input: PreviewAutomationOpenInput,
): PreviewAutomationOpenInput {
  const open = input.open ?? input.show;
  return {
    ...input,
    ...(open === undefined ? {} : { open, show: open }),
    reuseExistingTab: input.reuseExistingTab ?? true,
  };
}

const invoke = Effect.fn("PreviewToolkit.invoke")(function* <A>(
  operation: PreviewAutomationOperation,
  input: unknown,
  timeoutMs?: number,
  tabId?: PreviewTabId,
): Effect.fn.Return<
  { result: A; toolIcon?: ToolActivityIcon },
  import("@t3tools/contracts/previewAutomation").PreviewAutomationError,
  McpInvocationContext.McpInvocationContext | PreviewAutomationBroker.PreviewAutomationBroker
> {
  const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  let targetTabId = tabId;
  const result = yield* broker.invoke<A>({
    onTargetTab: (resolvedTabId) => {
      targetTabId = resolvedTabId;
    },
    scope,
    operation,
    input,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(tabId === undefined ? {} : { tabId }),
  });
  if (["status", "open", "navigate", "snapshot"].includes(operation)) return { result };
  const statusTabId =
    (operation !== "evaluate" && typeof result === "object" && result !== null
      ? (result as { tabId?: PreviewTabId }).tabId
      : undefined) ?? targetTabId;
  const page = yield* broker
    .invoke<Pick<PreviewAutomationStatus, "url">>({
      scope,
      operation: "status",
      input: { urlOnly: true },
      timeoutMs: 500,
      disconnectOnTimeout: false,
      updateCurrentTab: false,
      ...(statusTabId === undefined ? {} : { tabId: statusTabId }),
    })
    .pipe(Effect.orElseSucceed(() => null));
  return {
    result,
    ...(page?.url && /^https?:\/\//i.test(page.url) && page.url.length <= 4096
      ? { toolIcon: { _tag: "website" as const, pageUrl: page.url } }
      : {}),
  };
});

const invokeTargeted = <A extends object>(
  operation: PreviewAutomationOperation,
  input: {
    readonly tabId?: PreviewTabId | undefined;
    readonly [key: string]: unknown;
  },
  timeoutMs?: number,
) => {
  const { tabId, ...operationInput } = input;
  return invoke<A>(operation, operationInput, timeoutMs, tabId).pipe(
    Effect.map(({ result, toolIcon }) => ({
      ...result,
      ...(toolIcon ? { toolIcon } : {}),
    })),
  );
};

const decodeActInput = Record.map(PreviewAutomationActInputs, (schema) =>
  Schema.decodeUnknownEffect(schema),
);

const UploadedRecordingArtifact = Schema.Struct({
  ...PreviewAutomationRecordingArtifact.fields,
  uploadedAttachmentId: Schema.optional(Schema.String),
});
const decodeUploadedRecordingArtifact = Schema.decodeUnknownEffect(UploadedRecordingArtifact);

export const claimPreviewRecording = Effect.fn("PreviewToolkit.claimRecording")(function* (
  threadId: ThreadId,
  response: unknown,
) {
  const artifact = yield* decodeUploadedRecordingArtifact(response).pipe(
    Effect.mapError(
      (cause) =>
        new PreviewAutomationRecordingTransferError({
          threadId,
          cause,
        }),
    ),
  );
  if (!artifact.uploadedAttachmentId) {
    return yield* new PreviewAutomationRecordingDesktopUpdateRequiredError({ threadId });
  }
  const config = yield* ServerConfig.ServerConfig;
  const uuid = parseAttachmentUuid(artifact.uploadedAttachmentId);
  const extension = parseAttachmentFileExtension(artifact.uploadedAttachmentId);
  const threadSegment = toSafeThreadAttachmentSegment(threadId);
  const pendingId = `${PENDING_ATTACHMENT_THREAD_SEGMENT}-${uuid}-${extension}`;
  if (!uuid || !extension || !threadSegment || artifact.uploadedAttachmentId !== pendingId) {
    return yield* new PreviewAutomationRecordingTransferError({
      threadId,
    });
  }
  const finalId = `${threadSegment}-${uuid}-${extension}`;
  const currentPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${pendingId}.${extension}`,
  });
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${finalId}.${extension}`,
  });
  if (!currentPath || !finalPath) {
    return yield* new PreviewAutomationRecordingTransferError({ threadId });
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const validateFile = (filePath: string) =>
    fileSystem.stat(filePath).pipe(
      Effect.filterOrFail(
        (stat) =>
          stat.type === "File" &&
          Number(stat.size) === artifact.sizeBytes &&
          artifact.sizeBytes > 0 &&
          artifact.sizeBytes <= PROVIDER_SEND_TURN_MAX_FILE_BYTES,
        () => new PreviewAutomationRecordingTransferError({ threadId }),
      ),
    );
  yield* Effect.gen(function* () {
    yield* validateFile(currentPath);
    yield* fileSystem.rename(currentPath, finalPath);
  }).pipe(
    Effect.catchIf(
      (cause) =>
        cause._tag !== "PreviewAutomationRecordingTransferError" &&
        cause.reason._tag === "NotFound",
      () => validateFile(finalPath),
    ),
    Effect.mapError((cause) => new PreviewAutomationRecordingTransferError({ threadId, cause })),
  );
  const { uploadedAttachmentId: _uploadedAttachmentId, ...recording } = artifact;
  return { ...recording, id: finalId, path: finalPath };
});

/**
 * Copies one agent file into a pending attachment the desktop host can fetch
 * over HTTP, so bytes never ride the WebSocket. The copy is removed when the
 * enclosing scope closes; a crash leaves it for the stale-pending sweep.
 */
export const stageUploadFile = Effect.fn("PreviewToolkit.stageUploadFile")(function* (
  filePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const unreadable = (cause?: unknown) =>
    new PreviewAutomationFileUnreadableError({ path: filePath, cause });
  if (!path.isAbsolute(filePath)) return yield* unreadable();
  const stat = yield* fileSystem.stat(filePath).pipe(Effect.mapError(unreadable));
  if (stat.type !== "File") return yield* unreadable();
  const name = path.basename(filePath);
  const sizeBytes = Number(stat.size);
  if (sizeBytes > PREVIEW_UPLOAD_MAX_FILE_BYTES) {
    return yield* new PreviewAutomationFileTooLargeError({
      fileName: name,
      maximumBytes: PREVIEW_UPLOAD_MAX_FILE_BYTES,
    });
  }
  const extension = attachmentFileExtension(name);
  const attachmentId = createPendingAttachmentId(extension);
  const stagedPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${attachmentId}${extension}`,
  });
  if (!stagedPath) return yield* unreadable();
  yield* Effect.acquireRelease(
    fileSystem.copyFile(filePath, stagedPath).pipe(Effect.mapError(unreadable)),
    () => fileSystem.remove(stagedPath).pipe(Effect.ignore),
  );
  const url = yield* issueStagedAttachmentUrl({ attachmentId, fileName: name }).pipe(
    Effect.mapError(unreadable),
  );
  return { name, url, sizeBytes } satisfies PreviewAutomationUploadFile;
});

const uploadFiles = Effect.fn("PreviewToolkit.uploadFiles")(function* (
  input: PreviewAutomationUploadInput,
) {
  return yield* invokeTargeted<PreviewAutomationUploadResult>(
    "upload",
    input,
    PREVIEW_UPLOAD_TIMEOUT_MS,
  );
}, Effect.scoped);

const UploadedDownload = Schema.Struct({
  tabId: PreviewTabId,
  fileName: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Int,
  url: Schema.String,
  uploadedAttachmentId: Schema.String,
});
const decodeUploadedDownload = Schema.decodeUnknownEffect(UploadedDownload);

/** Moves an uploaded download out of pending attachments into the browser artifacts dir. */
export const claimPreviewDownload = Effect.fn("PreviewToolkit.claimDownload")(function* (
  threadId: ThreadId,
  response: unknown,
) {
  const transferError = (cause?: unknown) =>
    new PreviewAutomationFileTransferError({ threadId, cause });
  const download = yield* decodeUploadedDownload(response).pipe(Effect.mapError(transferError));
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const extension = parseAttachmentFileExtension(download.uploadedAttachmentId);
  const uuid = parseAttachmentUuid(download.uploadedAttachmentId);
  if (
    !uuid ||
    !extension ||
    download.uploadedAttachmentId !== `${PENDING_ATTACHMENT_THREAD_SEGMENT}-${uuid}-${extension}`
  ) {
    return yield* transferError();
  }
  const pendingPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${download.uploadedAttachmentId}.${extension}`,
  });
  if (!pendingPath) return yield* transferError();
  const fileName = safeFileNameSegment(download.fileName, "download");
  const directory = path.join(config.browserArtifactsDir, "downloads", NodeCrypto.randomUUID());
  const finalPath = path.join(directory, fileName);
  yield* Effect.gen(function* () {
    const stat = yield* fileSystem.stat(pendingPath);
    if (stat.type !== "File" || Number(stat.size) !== download.sizeBytes) {
      return yield* transferError();
    }
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    yield* fileSystem.rename(pendingPath, finalPath);
  }).pipe(Effect.mapError(transferError));
  return {
    tabId: download.tabId,
    fileName,
    path: finalPath,
    mimeType: download.mimeType,
    sizeBytes: download.sizeBytes,
    url: download.url,
  };
});

/**
 * `available` answers "is this tab automation-capable", which agents read as "may
 * I drive it". Only the broker knows whether a competing session has the tab, so
 * the pre-flight read every agent is told to make carries the hold too.
 */
const readStatusWithHold = Effect.fn("PreviewToolkit.statusWithHold")(function* (
  input: { readonly tabId?: PreviewTabId | undefined } | undefined,
) {
  const status = yield* invokeTargeted<PreviewAutomationStatus>("status", input ?? {});
  const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  const hold = yield* broker.readHold({
    scope,
    ...(status.tabId === null ? {} : { tabId: status.tabId }),
  });
  return hold === undefined
    ? status
    : { ...status, heldByAnotherSession: true, heldByThreadId: hold.threadId };
});

const handlers = {
  preview_dialog: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationStatus>("dialog", input),
  ),
  preview_status: McpToolAccess.readsAsCaller((input) => readStatusWithHold(input)),
  // Models often pass a dev server as both `url` and `target`; the target knows the environment.
  preview_open: McpToolAccess.actsAsCaller(({ target, url, ...input }) =>
    Effect.gen(function* () {
      const opened = yield* invokeTargeted<PreviewAutomationStatus>(
        "open",
        normalizePreviewOpenInput(
          target === undefined && url !== undefined ? { ...input, url } : input,
        ),
      );
      if (target === undefined || opened.tabId === null) return opened;
      return yield* invokeTargeted<PreviewAutomationStatus>("navigate", {
        target,
        tabId: opened.tabId,
        ...((input.open ?? input.show) === true
          ? { [PreviewAutomationBroker.explicitReveal]: true }
          : {}),
      });
    }),
  ),
  preview_navigate: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationStatus>("navigate", input, input.timeoutMs),
  ),
  preview_resize: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationResizeResult>("resize", input, input.timeoutMs),
  ),
  preview_set_appearance: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationSetColorSchemeResult>("setColorScheme", input),
  ),
  preview_snapshot: McpToolAccess.readsAsCaller((input) => {
    const { includeImage, save, ...operationInput } = input ?? {};
    // The saved file is for people, so it keeps the resolution the agent's image is capped below.
    return invokeTargeted<PreviewAutomationSnapshot | PreviewAutomationSnapshotMetadata>(
      "snapshot",
      {
        ...operationInput,
        ...(save === true ? { fullScreenshot: true } : {}),
        ...(includeImage === false && save !== true
          ? { includeImage: false, pixelsRequired: false }
          : {}),
      },
    );
  }),
  preview_upload: McpToolAccess.actsAsCaller((input) => uploadFiles(input)),
  preview_act: McpToolAccess.actsAsCaller(({ action, ...input }) =>
    // The flat schema offers modifiers to every action; decoding would silently drop them.
    (input.modifiers !== undefined && !("modifiers" in PreviewAutomationActInputs[action].fields)
      ? Effect.fail(
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `${action} does not take modifiers; only press does.`,
          }),
        )
      : decodeActInput[action](input).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: cause.message }),
          ),
        )
    ).pipe(
      Effect.flatMap((decoded) =>
        action === "upload"
          ? uploadFiles(decoded as PreviewAutomationUploadInput)
          : invokeTargeted<{
              fileChooser?: { multiple: boolean };
              selected?: ReadonlyArray<string>;
            }>(action, decoded, "timeoutMs" in decoded ? decoded.timeoutMs : undefined).pipe(
              Effect.map(({ toolIcon, fileChooser, selected }) => ({
                ...(toolIcon ? { toolIcon } : {}),
                ...(fileChooser ? { fileChooser } : {}),
                ...(selected ? { selected } : {}),
              })),
            ),
      ),
    ),
  ),
  preview_evaluate: McpToolAccess.actsAsCaller(({ tabId, ...input }) =>
    invoke<unknown>("evaluate", input, undefined, tabId).pipe(
      Effect.map(({ result, toolIcon }) => ({
        value: result ?? null,
        ...(toolIcon ? { toolIcon } : {}),
      })),
    ),
  ),
  preview_wait_for: McpToolAccess.readsAsCaller((input) =>
    invokeTargeted<object>("waitFor", input, input.timeoutMs),
  ),
  preview_recording_start: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationRecordingStatus>("recordingStart", input ?? {}).pipe(
      Effect.map((status) => ({ ...status, maxSizeBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES })),
    ),
  ),
  preview_recording_stop: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const { tabId, ...operationInput } = input;
      const response = yield* invoke<unknown>(
        "recordingStop",
        { ...operationInput, transferToEnvironment: true },
        PREVIEW_RECORDING_STOP_TIMEOUT_MS,
        tabId,
      );
      const artifact = yield* claimPreviewRecording(scope.thread.threadId, response.result);
      return { ...artifact, ...(response.toolIcon ? { toolIcon: response.toolIcon } : {}) };
    }),
  ),
  preview_download: McpToolAccess.actsAsCaller((input: PreviewAutomationDownloadInput) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
      const { tabId, ...operationInput } = input;
      const response = yield* invoke<unknown>(
        "download",
        operationInput,
        (input.timeoutMs ?? 15_000) + PREVIEW_FILE_TRANSFER_TIMEOUT_MS,
        tabId,
      );
      const artifact = yield* claimPreviewDownload(scope.thread.threadId, response.result);
      return { ...artifact, ...(response.toolIcon ? { toolIcon: response.toolIcon } : {}) };
    }),
  ),
  preview_close: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationCloseResult>("close", input ?? {}),
  ),
  preview_autofill: McpToolAccess.actsAsCaller((input) =>
    invokeTargeted<PreviewAutomationAutofillResult>("autofill", input ?? {}),
  ),
} satisfies McpToolAccess.Handlers<typeof PreviewToolkit.tools>;

const { preview_snapshot, ...standardHandlers } = handlers;

export const layerStandard = McpToolAccess.toLayer(PreviewStandardToolkit, standardHandlers);

export const layerSnapshot = McpToolAccess.toLayer(PreviewSnapshotToolkit, {
  preview_snapshot,
});
