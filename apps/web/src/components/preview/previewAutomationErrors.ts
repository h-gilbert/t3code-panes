import { EnvironmentId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  PreviewAutomationFileActionReason,
  PreviewAutomationFileTooLargeError,
  PreviewAutomationFileTransferError,
  type PreviewAutomationHost,
  PreviewAutomationOperation,
  PreviewAutomationRecordingTransferError,
  PreviewAutomationRecordingDesktopUpdateRequiredError,
  PreviewAutomationRecordingTooLargeError,
  PreviewAutomationRecordingDeadlineExpiredError,
  type PreviewAutomationRequest,
  PreviewAutomationResponse,
} from "@t3tools/contracts/previewAutomation";
import { PreviewTabId } from "@t3tools/contracts/preview";
import * as Schema from "effect/Schema";

export interface PreviewAutomationOperationContext {
  readonly requestId: PreviewAutomationRequest["requestId"];
  readonly operation: PreviewAutomationRequest["operation"];
  readonly environmentId: PreviewAutomationHost["environmentId"];
  readonly threadId: PreviewAutomationRequest["threadId"];
  readonly tabId: Exclude<PreviewAutomationRequest["tabId"], undefined> | null;
}

export class PreviewAutomationOverlayTimeoutError extends Schema.TaggedError<PreviewAutomationOverlayTimeoutError>()(
  "PreviewAutomationOverlayTimeoutError",
  {
    requestId: TrimmedNonEmptyString,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    timeoutMs: Schema.Int,
  },
) {
  get responseTag() {
    return "PreviewAutomationTimeoutError" as const;
  }

  override get message(): string {
    return `Preview webview for request ${this.requestId} on environment ${this.environmentId} thread ${this.threadId} did not register within ${this.timeoutMs}ms.`;
  }
}

export class PreviewAutomationNavigationTimeoutError extends Schema.TaggedError<PreviewAutomationNavigationTimeoutError>()(
  "PreviewAutomationNavigationTimeoutError",
  {
    requestId: TrimmedNonEmptyString,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: PreviewTabId,
    readiness: Schema.Literals(["domContentLoaded", "load"]),
    timeoutMs: Schema.Int,
  },
) {
  get responseTag() {
    return "PreviewAutomationTimeoutError" as const;
  }

  override get message(): string {
    return `Preview navigation for request ${this.requestId} on environment ${this.environmentId} thread ${this.threadId} tab ${this.tabId} did not reach ${this.readiness} readiness within ${this.timeoutMs}ms.`;
  }
}

export class PreviewAutomationViewportTimeoutError extends Schema.TaggedError<PreviewAutomationViewportTimeoutError>()(
  "PreviewAutomationViewportTimeoutError",
  {
    requestId: TrimmedNonEmptyString,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: PreviewTabId,
    timeoutMs: Schema.Int,
  },
) {
  get responseTag() {
    return "PreviewAutomationTimeoutError" as const;
  }

  override get message(): string {
    return `Preview viewport for request ${this.requestId} on environment ${this.environmentId} thread ${this.threadId} tab ${this.tabId} was not rendered within ${this.timeoutMs}ms.`;
  }
}

export class PreviewAutomationTargetUnavailableError extends Schema.TaggedError<PreviewAutomationTargetUnavailableError>()(
  "PreviewAutomationTargetUnavailableError",
  {
    requestId: TrimmedNonEmptyString,
    operation: PreviewAutomationOperation,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
    bridgeAvailable: Schema.Boolean,
  },
) {
  get responseTag() {
    return "PreviewAutomationTabNotFoundError" as const;
  }

  override get message(): string {
    return `Preview automation target for ${this.operation} request ${this.requestId} is unavailable on environment ${this.environmentId} thread ${this.threadId} (tab ${this.tabId ?? "unassigned"}, bridge ${this.bridgeAvailable ? "available" : "unavailable"}).`;
  }
}

export class PreviewAutomationRecordingNotActiveError extends Schema.TaggedError<PreviewAutomationRecordingNotActiveError>()(
  "PreviewAutomationRecordingNotActiveError",
  {
    requestId: TrimmedNonEmptyString,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
  },
) {
  get responseTag() {
    return "PreviewAutomationExecutionError" as const;
  }

  override get message(): string {
    return `Preview automation request ${this.requestId} found no active recording for tab ${this.tabId ?? "unassigned"} on environment ${this.environmentId} thread ${this.threadId}.`;
  }
}

export class PreviewAutomationTargetNotEditableHostError extends Schema.TaggedError<PreviewAutomationTargetNotEditableHostError>()(
  "PreviewAutomationTargetNotEditableHostError",
  {
    requestId: TrimmedNonEmptyString,
    operation: PreviewAutomationOperation,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
    selectorKind: Schema.optional(Schema.Literals(["focused-element", "locator", "selector"])),
    selectorLength: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  },
) {
  get responseTag() {
    return "PreviewAutomationTargetNotEditableError" as const;
  }

  override get message(): string {
    return `Preview automation ${this.operation} request ${this.requestId} requires an editable target in tab ${this.tabId ?? "unassigned"}.`;
  }
}

const targetNotEditableDiagnostics = (
  cause: unknown,
): {
  readonly selectorKind?: "focused-element" | "locator" | "selector";
  readonly selectorLength?: number;
} | null => {
  if (
    typeof cause !== "object" ||
    cause === null ||
    !("_tag" in cause) ||
    cause._tag !== "PreviewAutomationTargetNotEditableError"
  ) {
    return null;
  }
  const selectorKind =
    "selectorKind" in cause &&
    (cause.selectorKind === "focused-element" ||
      cause.selectorKind === "locator" ||
      cause.selectorKind === "selector")
      ? cause.selectorKind
      : undefined;
  const selectorLength =
    "selectorLength" in cause &&
    typeof cause.selectorLength === "number" &&
    Number.isInteger(cause.selectorLength) &&
    cause.selectorLength >= 0
      ? cause.selectorLength
      : undefined;
  return {
    ...(selectorKind === undefined ? {} : { selectorKind }),
    ...(selectorLength === undefined ? {} : { selectorLength }),
  };
};

// Electron rejects invoke calls with a plain Error, dropping custom fields.
// Recognize only our own bounded messages, never forward page HTML or raw causes.
const invalidSelectorDiagnostics = (cause: unknown): { matchCount?: number } | null => {
  if (typeof cause !== "object" || cause === null) return null;
  const message = "message" in cause && typeof cause.message === "string" ? cause.message : "";
  const matches =
    /Preview automation \w+ matched (\d+) elements; use a more specific selector/.exec(message);
  if (matches) {
    const matchCount = Number(matches[1]);
    return Number.isSafeInteger(matchCount) && matchCount >= 2 ? { matchCount } : {};
  }
  return ("_tag" in cause && cause._tag === "PreviewAutomationInvalidSelectorError") ||
    /Preview automation \w+ rejected (locator|selector)/.test(message)
    ? {}
    : null;
};

/** Desktop file-transfer failures carry their reason in the IPC error message. */
const FILE_ACTION_MESSAGE_PATTERN = /Preview file transfer \[([a-z-]+)\]/;
const isFileActionReason = Schema.is(PreviewAutomationFileActionReason);

const fileActionReason = (cause: unknown): PreviewAutomationFileActionReason | null => {
  if (typeof cause !== "object" || cause === null) return null;
  const message = "message" in cause && typeof cause.message === "string" ? cause.message : "";
  const reason = FILE_ACTION_MESSAGE_PATTERN.exec(message)?.[1];
  return isFileActionReason(reason) ? reason : null;
};

export class PreviewAutomationFileActionHostError extends Schema.TaggedError<PreviewAutomationFileActionHostError>()(
  "PreviewAutomationFileActionHostError",
  {
    requestId: TrimmedNonEmptyString,
    operation: PreviewAutomationOperation,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
    reason: PreviewAutomationFileActionReason,
  },
) {
  get responseTag() {
    return "PreviewAutomationFileActionError" as const;
  }
  override get message(): string {
    return `Preview automation ${this.operation} could not complete its file transfer (${this.reason}).`;
  }
}

export class PreviewAutomationInvalidSelectorHostError extends Schema.TaggedError<PreviewAutomationInvalidSelectorHostError>()(
  "PreviewAutomationInvalidSelectorHostError",
  {
    requestId: TrimmedNonEmptyString,
    operation: PreviewAutomationOperation,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
    matchCount: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(2))),
  },
) {
  get responseTag() {
    return "PreviewAutomationInvalidSelectorError" as const;
  }
  override get message(): string {
    return this.matchCount === undefined
      ? "Invalid selector. Use a valid, unique selector from preview_snapshot."
      : `Selector matched ${this.matchCount} elements. Use a more specific selector from preview_snapshot.`;
  }
}

export class PreviewAutomationOperationError extends Schema.TaggedError<PreviewAutomationOperationError>()(
  "PreviewAutomationOperationError",
  {
    requestId: TrimmedNonEmptyString,
    operation: PreviewAutomationOperation,
    environmentId: EnvironmentId,
    threadId: ThreadId,
    tabId: Schema.NullOr(PreviewTabId),
    cause: Schema.Defect(),
  },
) {
  static fromCause(
    input: PreviewAutomationOperationContext & { readonly cause: unknown },
  ): PreviewAutomationHostError {
    if (isPreviewAutomationHostError(input.cause)) return input.cause;
    const selector = invalidSelectorDiagnostics(input.cause);
    if (selector) {
      return new PreviewAutomationInvalidSelectorHostError({
        requestId: input.requestId,
        operation: input.operation,
        environmentId: input.environmentId,
        threadId: input.threadId,
        tabId: input.tabId,
        ...selector,
      });
    }
    const reason = fileActionReason(input.cause);
    if (reason) {
      return new PreviewAutomationFileActionHostError({
        requestId: input.requestId,
        operation: input.operation,
        environmentId: input.environmentId,
        threadId: input.threadId,
        tabId: input.tabId,
        reason,
      });
    }
    const diagnostics = targetNotEditableDiagnostics(input.cause);
    return diagnostics
      ? new PreviewAutomationTargetNotEditableHostError({
          requestId: input.requestId,
          operation: input.operation,
          environmentId: input.environmentId,
          threadId: input.threadId,
          tabId: input.tabId,
          ...diagnostics,
        })
      : new PreviewAutomationOperationError(input);
  }

  get responseTag() {
    return "PreviewAutomationExecutionError" as const;
  }

  override get message(): string {
    return `Preview automation ${this.operation} request ${this.requestId} failed on environment ${this.environmentId} thread ${this.threadId} (tab ${this.tabId ?? "unassigned"}).`;
  }
}

export const PreviewAutomationHostError = Schema.Union([
  PreviewAutomationInvalidSelectorHostError,
  PreviewAutomationFileActionHostError,
  PreviewAutomationFileTooLargeError,
  PreviewAutomationFileTransferError,
  PreviewAutomationRecordingTransferError,
  PreviewAutomationRecordingDesktopUpdateRequiredError,
  PreviewAutomationRecordingTooLargeError,
  PreviewAutomationRecordingDeadlineExpiredError,
  PreviewAutomationOverlayTimeoutError,
  PreviewAutomationNavigationTimeoutError,
  PreviewAutomationViewportTimeoutError,
  PreviewAutomationTargetUnavailableError,
  PreviewAutomationRecordingNotActiveError,
  PreviewAutomationTargetNotEditableHostError,
  PreviewAutomationOperationError,
]);
export type PreviewAutomationHostError = typeof PreviewAutomationHostError.Type;

const isPreviewAutomationHostError = Schema.is(PreviewAutomationHostError);

export function serializePreviewAutomationHostError(
  error: PreviewAutomationHostError,
): NonNullable<PreviewAutomationResponse["error"]> {
  const detail = Object.fromEntries(
    Object.entries(error).filter(
      ([key]) =>
        key !== "_tag" && key !== "cause" && key !== "name" && key !== "message" && key !== "stack",
    ),
  );
  return {
    _tag: "responseTag" in error ? error.responseTag : error._tag,
    message: error.message,
    ...(Object.keys(detail).length === 0 ? {} : { detail }),
  };
}

/**
 * A failure the window that owns the tab already serialized. Passed through
 * unchanged so the agent sees the owner's error, not a relay wrapper.
 */
export class RelayedPreviewAutomationError extends Schema.TaggedError<RelayedPreviewAutomationError>()(
  "RelayedPreviewAutomationError",
  { serialized: Schema.required(PreviewAutomationResponse.fields.error) },
) {
  override get message(): string {
    return this.serialized.message;
  }
}
