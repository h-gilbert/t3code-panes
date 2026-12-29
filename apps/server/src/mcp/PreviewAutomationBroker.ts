import { PreviewTabId } from "@t3tools/contracts/preview";
import {
  PREVIEW_AUTOMATION_V1_OPERATIONS,
  PreviewAutomationBusyError,
  PreviewAutomationClientDisconnectedError,
  PreviewAutomationControlInterruptedError,
  PreviewAutomationControlReason,
  PreviewAutomationExecutionError,
  SERVER_BROWSER_AUTOMATION_CLIENT_ID,
  PreviewAutomationInvalidSelectorError,
  PreviewAutomationMalformedResponseError,
  PreviewAutomationNoAvailableHostError,
  PreviewAutomationRemoteUnavailableError,
  PreviewAutomationRecordingTransferError,
  PreviewAutomationRecordingDesktopUpdateRequiredError,
  PreviewAutomationRecordingTooLargeError,
  PreviewAutomationFileActionError,
  PreviewAutomationFileActionReason,
  PreviewAutomationFileTooLargeError,
  PreviewAutomationFileTransferError,
  PREVIEW_UPLOAD_MAX_FILE_BYTES,
  PreviewAutomationRecordingDeadlineExpiredError,
  PreviewAutomationRequestQueueClosedError,
  PreviewAutomationResultTooLargeError,
  PreviewAutomationTabNotFoundError,
  PreviewAutomationTargetNotEditableError,
  PreviewAutomationTimeoutError,
  PreviewAutomationTimeoutDetail,
  PreviewAutomationUnsupportedClientError,
  type PreviewAutomationError,
  type PreviewAutomationOperation,
  type PreviewAutomationHost,
  type PreviewAutomationHostFocus,
  type PreviewAutomationResponse,
  type PreviewAutomationStreamEvent,
} from "@t3tools/contracts/previewAutomation";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import * as Context from "effect/Context";
import type * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as McpInvocationContext from "./McpInvocationContext.ts";

/** How long past a request's timeout an evicting caller waits for the host's own reply. */
export const PREVIEW_AUTOMATION_RESPONSE_GRACE_MS = 5_000;

// Carry an explicit preview_open reveal through navigation only on the in-process host.
export const explicitReveal = Symbol("explicitReveal");

export interface PreviewAutomationInvokeInput {
  readonly scope: McpInvocationContext.McpThreadInvocationScope;
  readonly operation: PreviewAutomationOperation;
  readonly input: unknown;
  readonly tabId?: PreviewTabId;
  readonly timeoutMs?: number;
  /** A best-effort read may time out while the guest navigates without losing its host. */
  readonly disconnectOnTimeout?: boolean;
  /** Background metadata reads must not change the agent's current tab. */
  readonly updateCurrentTab?: boolean;
  readonly onTargetTab?: (tabId: PreviewTabId | undefined) => void;
}

export interface PreviewAutomationConnectOptions {
  readonly preferred?: boolean;
}

export class PreviewAutomationBroker extends Context.Service<
  PreviewAutomationBroker,
  {
    readonly connect: (
      host: PreviewAutomationHost,
      options?: PreviewAutomationConnectOptions,
    ) => Effect.Effect<Stream.Stream<PreviewAutomationStreamEvent>>;
    readonly focusHost: (host: PreviewAutomationHostFocus) => Effect.Effect<void>;
    readonly respond: (
      response: PreviewAutomationResponse,
    ) => Effect.Effect<void, PreviewAutomationError>;
    readonly invoke: <A = unknown>(
      request: PreviewAutomationInvokeInput,
    ) => Effect.Effect<A, PreviewAutomationError>;
    /**
     * The session driving the caller's target tab right now, when it is not the
     * caller. `preview_status` reports this so an agent can tell "a browser
     * exists" from "I may drive it".
     */
    readonly readHold: (request: {
      readonly scope: McpInvocationContext.McpThreadInvocationScope;
      readonly tabId?: PreviewTabId;
    }) => Effect.Effect<PreviewAutomationHold | undefined>;
  }
>()("t3/mcp/PreviewAutomationBroker") {}

interface ClientConnection {
  readonly clientId: string;
  readonly connectionId: string;
  readonly environmentId: PreviewAutomationHost["environmentId"];
  readonly supportedOperations: ReadonlySet<PreviewAutomationOperation>;
  readonly focused: boolean;
  readonly preferred: boolean;
  readonly liveTabs: NonNullable<PreviewAutomationHostFocus["liveTabs"]>;
  readonly focusOrder: number;
  readonly queue: Queue.Queue<PreviewAutomationStreamEvent, Cause.Done>;
}

interface PendingRequest {
  readonly queue: ClientConnection["queue"];
  readonly deferred: Deferred.Deferred<unknown, PreviewAutomationError>;
  readonly context: PreviewAutomationRequestErrorContext;
}

/** A lease belongs to this exact connectionId/queue; replacing the host invalidates it. */
interface HostAssignment {
  readonly clientId: ClientConnection["clientId"];
  readonly connectionId: ClientConnection["connectionId"];
  readonly queue: ClientConnection["queue"];
  readonly tabId?: PreviewTabId | undefined;
  /** An answer that only reports a tab is outdated when its request is older than this. */
  readonly tabSequence?: number;
  /** Newest request where the agent opened or named the tab itself. */
  readonly pickSequence?: number;
  /** Closed or missing tabs; requests older than the number cannot bring them back. */
  readonly goneTabs?: ReadonlyMap<PreviewTabId, number>;
}

// A request holds only its tab; the desktop host serializes native focus separately.
interface HostHolder {
  readonly providerSessionId: string;
  readonly threadId: McpInvocationContext.McpThreadInvocationScope["thread"]["threadId"];
  readonly connectionId: ClientConnection["connectionId"];
  readonly requestId: string;
}

/** What a competing session needs to know about a tab it cannot drive yet. */
export interface PreviewAutomationHold {
  readonly providerSessionId: string;
  readonly threadId: McpInvocationContext.McpThreadInvocationScope["thread"]["threadId"];
}

interface PreviewAutomationRequestErrorContext {
  readonly operation: PreviewAutomationOperation;
  readonly environmentId: McpInvocationContext.McpThreadInvocationScope["environmentId"];
  readonly threadId: McpInvocationContext.McpThreadCaller["threadId"];
  readonly providerSessionId: string;
  readonly providerInstanceId: McpInvocationContext.McpThreadCaller["providerInstanceId"];
  readonly clientId: string;
  readonly connectionId: ClientConnection["connectionId"];
  readonly requestId: string;
  readonly tabId?: PreviewTabId;
  readonly timeoutMs: number;
  readonly selectorKind?: "locator" | "selector";
  readonly selectorLength?: number;
}

interface BrokerState {
  readonly clients: ReadonlyMap<string, ClientConnection>;
  readonly assignments: ReadonlyMap<string, HostAssignment>;
  /** Keyed by `driveKey`: one entry per tab being driven right now. */
  readonly holders: ReadonlyMap<string, HostHolder>;
  readonly pending: ReadonlyMap<string, PendingRequest>;
  readonly requestSequence: number;
  readonly focusSequence: number;
}

type InvokeRoute =
  | { readonly type: "no-host" }
  | {
      readonly type: "busy";
      readonly holder: HostHolder;
      readonly tabId: PreviewTabId | undefined;
    }
  | {
      readonly type: "route";
      readonly connection: ClientConnection;
      readonly requestId: string;
      readonly requestContext: PreviewAutomationRequestErrorContext;
      readonly requestSequence: number;
      /** Set when this request claimed the tab, so settling releases it. */
      readonly driveKey: string | undefined;
    };

const removeConnectionFromState = (
  current: BrokerState,
  clientId: string,
  queue: ClientConnection["queue"],
): { readonly state: BrokerState; readonly disconnected: ReadonlyArray<PendingRequest> } => {
  const clients = new Map(current.clients);
  const assignments = new Map(current.assignments);
  const holders = new Map(current.holders);
  const pending = new Map(current.pending);
  const disconnected: PendingRequest[] = [];
  const removedConnection = current.clients.get(clientId);
  if (removedConnection?.queue === queue) clients.delete(clientId);
  for (const [assignmentKey, assignment] of assignments) {
    if (assignment.queue === queue) assignments.delete(assignmentKey);
  }
  // A request settling releases its own claim, but a host that vanishes without
  // its in-flight fiber unwinding would otherwise strand one. Drop every claim
  // driven through the connection going away — and only that connection, since a
  // stale client entry may name a host that has already been replaced.
  if (removedConnection?.queue === queue) {
    for (const [key, holder] of holders) {
      if (holder.connectionId === removedConnection.connectionId) holders.delete(key);
    }
  }
  for (const [requestId, entry] of pending) {
    if (entry.queue !== queue) continue;
    pending.delete(requestId);
    disconnected.push(entry);
  }
  return {
    state: { ...current, clients, assignments, holders, pending },
    disconnected,
  };
};

const selectorDiagnosticsFromInput = (
  input: unknown,
): Pick<PreviewAutomationRequestErrorContext, "selectorKind" | "selectorLength"> => {
  if (typeof input !== "object" || input === null) return {};
  if ("locator" in input && typeof input.locator === "string") {
    return { selectorKind: "locator", selectorLength: input.locator.length };
  }
  if ("selector" in input && typeof input.selector === "string") {
    return { selectorKind: "selector", selectorLength: input.selector.length };
  }
  return {};
};

/** Codex/OpenCode share sessions across threads; include thread id to isolate tabs and ownership. */
const hostAssignmentKey = (scope: McpInvocationContext.McpThreadInvocationScope): string =>
  `${scope.environmentId}\u0000${scope.thread.providerSessionId}\u0000${scope.thread.threadId}`;

/**
 * Operations that actively drive a tab (input, navigation, lifecycle) and must
 * not interleave between provider sessions on that tab. Passive reads (`status`,
 * `snapshot`, `waitFor`) are omitted: they neither mutate the page nor steal
 * focus, so they run concurrently and never claim a tab.
 */
const PREVIEW_AUTOMATION_EXCLUSIVE_OPERATIONS: ReadonlySet<PreviewAutomationOperation> = new Set([
  "open",
  "navigate",
  "click",
  "type",
  "press",
  "scroll",
  "evaluate",
  "resize",
  "setColorScheme",
  "close",
  "autofill",
  "recordingStart",
  "recordingStop",
  "upload",
  "download",
]);

/**
 * What an exclusive operation claims. A resolved tab keys on the tab, so
 * sessions driving different tabs never meet. Before a session has a tab —
 * concurrent first `open` calls from subagents sharing one thread's credential —
 * it keys on the session, which is the same collision domain one step earlier.
 */
const driveKey = (
  scope: McpInvocationContext.McpThreadInvocationScope,
  tabId: PreviewTabId | undefined,
): string =>
  tabId === undefined
    ? `session\u0000${hostAssignmentKey(scope)}`
    : `tab\u0000${scope.environmentId}\u0000${tabId}`;

const isExclusiveOperation = (operation: PreviewAutomationOperation): boolean =>
  PREVIEW_AUTOMATION_EXCLUSIVE_OPERATIONS.has(operation);

const isPreviewTabId = Schema.is(PreviewTabId);
const decodeControlReason = Schema.decodeUnknownOption(PreviewAutomationControlReason);

const readResultTabId = (result: unknown): PreviewTabId | null | undefined => {
  if (typeof result !== "object" || result === null || !("tabId" in result)) return undefined;
  const tabId = result.tabId;
  return tabId === null || isPreviewTabId(tabId) ? tabId : undefined;
};

const supportsOperation = (
  connection: ClientConnection,
  operation: PreviewAutomationOperation,
): boolean => connection.supportedOperations.has(operation);

type RemoteDetailKind = "null" | "array" | "object" | "string" | "number" | "boolean";

function remoteDetailKind(detail: unknown): RemoteDetailKind {
  if (detail === null) return "null";
  if (Array.isArray(detail)) return "array";
  switch (typeof detail) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "object";
  }
}

const readRemoteTimeoutMs = (detail: unknown): number | undefined => {
  if (typeof detail !== "object" || detail === null || !("timeoutMs" in detail)) return undefined;
  const timeoutMs = detail.timeoutMs;
  return typeof timeoutMs === "number" && Number.isInteger(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : undefined;
};

const isFileActionReason = Schema.is(PreviewAutomationFileActionReason);
/** Enough for a browser's own error line, such as a refused connection and its URL. */
const readRemoteReason = (detail: unknown): string | undefined =>
  typeof detail === "object" &&
  detail !== null &&
  "reason" in detail &&
  typeof detail.reason === "string"
    ? detail.reason
    : undefined;

const MAX_REASON_CHARS = 500;

const truncateReason = (reason: string): string => {
  const last = reason.charCodeAt(MAX_REASON_CHARS - 1);
  const next = reason.charCodeAt(MAX_REASON_CHARS);
  const splitsPair = last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
  return reason.slice(0, splitsPair ? MAX_REASON_CHARS - 1 : MAX_REASON_CHARS);
};
const decodeTimeoutDetail = Schema.decodeUnknownOption(PreviewAutomationTimeoutDetail);

const classifyResponseError = (
  context: PreviewAutomationRequestErrorContext,
  error: NonNullable<PreviewAutomationResponse["error"]>,
): PreviewAutomationError => {
  const remoteDiagnostics = {
    remoteTag: error._tag,
    remoteMessageLength: error.message.length,
    ...(error.detail === undefined ? {} : { remoteDetailKind: remoteDetailKind(error.detail) }),
    cause: error,
  };
  switch (error._tag) {
    case "PreviewAutomationRecordingDesktopUpdateRequiredError":
      return new PreviewAutomationRecordingDesktopUpdateRequiredError({
        threadId: context.threadId,
        cause: error,
      });
    case "PreviewAutomationRecordingTooLargeError":
      return new PreviewAutomationRecordingTooLargeError({
        threadId: context.threadId,
        cause: error,
      });
    case "PreviewAutomationRecordingDeadlineExpiredError":
      return new PreviewAutomationRecordingDeadlineExpiredError({
        threadId: context.threadId,
        cause: error,
      });
    case "PreviewAutomationFileActionError": {
      const reason =
        typeof error.detail === "object" && error.detail !== null && "reason" in error.detail
          ? error.detail.reason
          : undefined;
      if (isFileActionReason(reason)) {
        return new PreviewAutomationFileActionError({
          threadId: context.threadId,
          reason,
          cause: error,
        });
      }
      return new PreviewAutomationExecutionError({ ...context, ...remoteDiagnostics });
    }
    case "PreviewAutomationFileTooLargeError": {
      const detail =
        typeof error.detail === "object" && error.detail !== null ? error.detail : undefined;
      return new PreviewAutomationFileTooLargeError({
        fileName:
          detail && "fileName" in detail && typeof detail.fileName === "string"
            ? detail.fileName
            : "The file",
        maximumBytes:
          detail &&
          "maximumBytes" in detail &&
          typeof detail.maximumBytes === "number" &&
          Number.isSafeInteger(detail.maximumBytes) &&
          detail.maximumBytes > 0
            ? detail.maximumBytes
            : context.operation === "upload"
              ? PREVIEW_UPLOAD_MAX_FILE_BYTES
              : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      });
    }
    case "PreviewAutomationFileTransferError":
      return new PreviewAutomationFileTransferError({
        threadId: context.threadId,
        cause: error,
      });
    case "PreviewAutomationRecordingTransferError":
      return new PreviewAutomationRecordingTransferError({
        threadId: context.threadId,
        cause: error,
      });
    case "PreviewAutomationNoAvailableHostError":
      return new PreviewAutomationNoAvailableHostError({
        ...context,
        ...remoteDiagnostics,
      });
    case "PreviewAutomationUnsupportedClientError":
      return new PreviewAutomationUnsupportedClientError({
        ...context,
        ...remoteDiagnostics,
      });
    case "PreviewAutomationTabNotFoundError":
      return new PreviewAutomationTabNotFoundError({
        ...context,
        ...remoteDiagnostics,
      });
    case "PreviewAutomationTimeoutError": {
      const rawDetail = error.detail;
      const reportedStages =
        typeof rawDetail === "object" &&
        rawDetail !== null &&
        "stages" in rawDetail &&
        Array.isArray(rawDetail.stages)
          ? rawDetail.stages
          : [];
      const stages = (["text", "accessibility", "screenshot"] as const).filter((stage) =>
        reportedStages.includes(stage),
      );
      const remoteTimeoutMs = readRemoteTimeoutMs(error.detail);
      const detail = decodeTimeoutDetail(error.detail);
      const remoteReason = readRemoteReason(error.detail);
      return new PreviewAutomationTimeoutError({
        ...context,
        ...remoteDiagnostics,
        ...(context.clientId === SERVER_BROWSER_AUTOMATION_CLIENT_ID && remoteReason !== undefined
          ? { reason: truncateReason(remoteReason) }
          : {}),
        ...(remoteTimeoutMs === undefined
          ? {}
          : { timeoutMs: Math.min(context.timeoutMs, remoteTimeoutMs) }),
        ...(stages?.length ? { stages } : {}),
        ...(Option.isSome(detail) ? { pendingStages: detail.value.pendingStages } : {}),
      });
    }
    case "PreviewAutomationControlInterruptedError": {
      const reason = decodeControlReason(error.detail);
      return new PreviewAutomationControlInterruptedError({
        ...context,
        ...remoteDiagnostics,
        ...(Option.isSome(reason) ? { reason: reason.value } : {}),
      });
    }
    case "PreviewAutomationInvalidSelectorError": {
      const detail = error.detail;
      const matchCount =
        typeof detail === "object" &&
        detail !== null &&
        "matchCount" in detail &&
        typeof detail.matchCount === "number" &&
        Number.isSafeInteger(detail.matchCount) &&
        detail.matchCount >= 2
          ? detail.matchCount
          : undefined;
      const staleRef =
        typeof error.detail === "object" &&
        error.detail !== null &&
        "staleRef" in error.detail &&
        error.detail.staleRef === true;
      return new PreviewAutomationInvalidSelectorError({
        ...(matchCount === undefined ? {} : { matchCount }),
        ...context,
        ...remoteDiagnostics,
        ...(staleRef ? { staleRef } : {}),
      });
    }
    case "PreviewAutomationTargetNotEditableError": {
      const detail =
        typeof error.detail === "object" && error.detail !== null ? error.detail : undefined;
      const remoteSelectorKind =
        detail &&
        "selectorKind" in detail &&
        (detail.selectorKind === "focused-element" ||
          detail.selectorKind === "locator" ||
          detail.selectorKind === "selector")
          ? detail.selectorKind
          : undefined;
      const remoteSelectorLength =
        detail &&
        "selectorLength" in detail &&
        typeof detail.selectorLength === "number" &&
        Number.isInteger(detail.selectorLength) &&
        detail.selectorLength >= 0
          ? detail.selectorLength
          : undefined;
      return new PreviewAutomationTargetNotEditableError({
        ...context,
        ...remoteDiagnostics,
        ...(remoteSelectorKind === undefined && context.selectorKind === undefined
          ? {}
          : { selectorKind: remoteSelectorKind ?? context.selectorKind }),
        ...(remoteSelectorLength === undefined && context.selectorLength === undefined
          ? {}
          : { selectorLength: remoteSelectorLength ?? context.selectorLength }),
      });
    }
    case "PreviewAutomationResultTooLargeError": {
      const detail =
        typeof error.detail === "object" && error.detail !== null ? error.detail : undefined;
      const maximumBytes =
        detail &&
        "maximumBytes" in detail &&
        typeof detail.maximumBytes === "number" &&
        Number.isInteger(detail.maximumBytes) &&
        detail.maximumBytes > 0
          ? detail.maximumBytes
          : undefined;
      return new PreviewAutomationResultTooLargeError({
        ...context,
        ...remoteDiagnostics,
        ...(maximumBytes === undefined ? {} : { maximumBytes }),
      });
    }
    case "PreviewAutomationUnavailableError":
      return new PreviewAutomationRemoteUnavailableError({
        ...context,
        ...remoteDiagnostics,
      });
    default:
      return new PreviewAutomationExecutionError({
        ...context,
        ...remoteDiagnostics,
        ...(context.clientId === SERVER_BROWSER_AUTOMATION_CLIENT_ID
          ? { reason: truncateReason(error.message) }
          : {}),
      });
  }
};

export const make = Effect.gen(function* PreviewAutomationBrokerMake() {
  const random = yield* SecureRandom.SecureRandom;
  const state = yield* SynchronizedRef.make<BrokerState>({
    clients: new Map(),
    assignments: new Map(),
    holders: new Map(),
    pending: new Map(),
    requestSequence: 0,
    focusSequence: 0,
  });

  const closeConnection = Effect.fn("PreviewAutomationBroker.closeConnection")(function* (
    queue: ClientConnection["queue"],
    disconnected: ReadonlyArray<PendingRequest>,
    completeStream = false,
  ) {
    if (completeStream) {
      // Close the evicted generation's RPC stream so a responsive desktop can re-register.
      yield* Queue.clear(queue);
      yield* Queue.end(queue);
    } else {
      // Replaced registrations must not reconnect and displace their successor.
      yield* Queue.shutdown(queue);
    }
    yield* Effect.forEach(
      disconnected,
      ({ deferred, context }) =>
        Deferred.fail(deferred, new PreviewAutomationClientDisconnectedError(context)),
      { discard: true },
    );
  });

  const disconnect = Effect.fn("PreviewAutomationBroker.disconnect")(function* (
    clientId: string,
    queue: ClientConnection["queue"],
    completeStream = false,
  ) {
    yield* SynchronizedRef.modifyEffect(state, (current) => {
      if (current.clients.get(clientId)?.queue !== queue) {
        return Effect.succeed([undefined, current] as const);
      }
      const removed = removeConnectionFromState(current, clientId, queue);
      return closeConnection(queue, removed.disconnected, completeStream).pipe(
        Effect.as([undefined, removed.state] as const),
      );
    });
  });

  const acquireConnection = Effect.fn("PreviewAutomationBroker.acquireConnection")(function* (
    host: PreviewAutomationHost,
    options: PreviewAutomationConnectOptions | undefined,
  ) {
    const clientId = host.clientId;
    const queue = yield* Queue.unbounded<PreviewAutomationStreamEvent, Cause.Done>();
    const connectionId = yield* random.uuidV4();
    yield* Queue.offer(queue, { type: "connected", connectionId });
    const connection: ClientConnection = {
      clientId,
      connectionId,
      environmentId: host.environmentId,
      supportedOperations: new Set(host.supportedOperations ?? PREVIEW_AUTOMATION_V1_OPERATIONS),
      focused: false,
      preferred: options?.preferred ?? false,
      liveTabs: [],
      focusOrder: 0,
      queue,
    };
    const registration = yield* SynchronizedRef.modify(state, (current) => {
      const previousConnection = current.clients.get(clientId);
      const removed = previousConnection
        ? removeConnectionFromState(current, clientId, previousConnection.queue)
        : { state: current, disconnected: [] };
      const clients = new Map(removed.state.clients);
      const focusSequence = removed.state.focusSequence + 1;
      const registeredConnection = { ...connection, focusOrder: focusSequence };
      clients.set(clientId, registeredConnection);
      return [
        {
          previousConnection,
          disconnected: removed.disconnected,
          registeredConnection,
        },
        { ...removed.state, clients, focusSequence },
      ] as const;
    });
    if (registration.previousConnection) {
      yield* closeConnection(registration.previousConnection.queue, registration.disconnected);
    }
    return registration.registeredConnection;
  });

  const connect: PreviewAutomationBroker["Service"]["connect"] = Effect.fn(
    "PreviewAutomationBroker.connect",
  )((host, options) =>
    Effect.succeed(
      Stream.unwrap(
        Effect.acquireRelease(acquireConnection(host, options), (connection) =>
          disconnect(connection.clientId, connection.queue),
        ).pipe(Effect.map((connection) => Stream.fromQueue(connection.queue))),
      ),
    ),
  );

  const focusHost: PreviewAutomationBroker["Service"]["focusHost"] = Effect.fn(
    "PreviewAutomationBroker.focusHost",
  )(function* (host) {
    yield* SynchronizedRef.update(state, (current) => {
      const currentHost = current.clients.get(host.clientId);
      if (
        !currentHost ||
        currentHost.environmentId !== host.environmentId ||
        currentHost.connectionId !== host.connectionId
      ) {
        return current;
      }
      const clients = new Map(current.clients);
      const focusSequence = host.focused ? current.focusSequence + 1 : current.focusSequence;
      clients.set(host.clientId, {
        ...currentHost,
        focused: host.focused,
        liveTabs: host.liveTabs ?? currentHost.liveTabs,
        focusOrder: host.focused ? focusSequence : currentHost.focusOrder,
      });
      return { ...current, clients, focusSequence };
    });
  });

  const respond: PreviewAutomationBroker["Service"]["respond"] = Effect.fn(
    "PreviewAutomationBroker.respond",
  )(function* (response) {
    const pending = yield* SynchronizedRef.modify(state, (current) => {
      const entry = current.pending.get(response.requestId);
      if (
        !entry ||
        entry.context.clientId !== response.clientId ||
        entry.context.connectionId !== response.connectionId
      ) {
        return [undefined, current] as const;
      }
      const next = new Map(current.pending);
      next.delete(response.requestId);
      return [entry, { ...current, pending: next }] as const;
    });
    if (!pending) return;
    if (response.ok) {
      yield* Deferred.succeed(pending.deferred, response.result);
    } else {
      yield* Deferred.fail(
        pending.deferred,
        response.error
          ? classifyResponseError(pending.context, response.error)
          : new PreviewAutomationMalformedResponseError(pending.context),
      );
    }
  });

  const invoke = Effect.fn("PreviewAutomationBroker.invoke")(function* <A = unknown>(
    input: Parameters<PreviewAutomationBroker["Service"]["invoke"]>[0],
  ): Effect.fn.Return<A, PreviewAutomationError> {
    const deferred = yield* Deferred.make<unknown, PreviewAutomationError>();
    const exclusive = isExclusiveOperation(input.operation);
    const route = yield* SynchronizedRef.modify(
      state,
      (current): readonly [InvokeRoute, BrokerState] => {
        const assignments = new Map(
          Array.from(current.assignments).filter(([, assignment]) => {
            const connection = current.clients.get(assignment.clientId);
            return (
              connection?.connectionId === assignment.connectionId &&
              connection.queue === assignment.queue
            );
          }),
        );
        const assignmentKey = hostAssignmentKey(input.scope);
        const assigned = assignments.get(assignmentKey);
        const assignedConnection = assigned ? current.clients.get(assigned.clientId) : undefined;
        const hasLiveAssignment = assignedConnection?.environmentId === input.scope.environmentId;
        // A live lease stays on its cookie and DOM runtime; only dead leases fail over.
        const ownsTargetTab = (host: ClientConnection, visibleOnly = false) =>
          host.liveTabs.some(
            (tab) =>
              tab.threadId === input.scope.thread.threadId &&
              (!visibleOnly || tab.visible === true) &&
              (input.tabId === undefined || tab.tabId === input.tabId),
          );
        const connection =
          hasLiveAssignment && supportsOperation(assignedConnection, input.operation)
            ? assignedConnection
            : hasLiveAssignment
              ? undefined
              : Array.from(current.clients.values())
                  .filter(
                    (host) =>
                      host.environmentId === input.scope.environmentId &&
                      supportsOperation(host, input.operation),
                  )
                  .sort(
                    (left, right) =>
                      Number(input.tabId !== undefined && ownsTargetTab(right)) -
                        Number(input.tabId !== undefined && ownsTargetTab(left)) ||
                      Number(right.preferred) - Number(left.preferred) ||
                      Number(ownsTargetTab(right, true)) - Number(ownsTargetTab(left, true)) ||
                      Number(ownsTargetTab(right)) - Number(ownsTargetTab(left)) ||
                      Number(right.focused) - Number(left.focused) ||
                      right.focusOrder - left.focusOrder,
                  )[0];
        if (!connection) {
          if (!hasLiveAssignment) assignments.delete(assignmentKey);
          return [{ type: "no-host" as const }, { ...current, assignments }] as const;
        }
        // First open may install Chromium for ten minutes; keep it alive without replaying effects.
        const timeoutMs =
          input.timeoutMs ??
          (input.operation === "open" && connection.preferred ? 660_000 : 15_000);
        const canReuseAssignedTab =
          assigned !== undefined &&
          assigned.connectionId === connection.connectionId &&
          assigned.queue === connection.queue;
        const targetTabId = input.tabId ?? (canReuseAssignedTab ? assigned.tabId : undefined);
        // Exclusive-use guard: while one provider session has a request in flight
        // against this tab, refuse a competing session's interaction rather than
        // interleave two drivers on one DOM. Another tab is never blocked, and
        // passive reads skip this entirely.
        const claimKey = exclusive ? driveKey(input.scope, targetTabId) : undefined;
        if (claimKey !== undefined) {
          const holder = current.holders.get(claimKey);
          if (
            holder !== undefined &&
            holder.providerSessionId !== input.scope.thread.providerSessionId
          ) {
            return [
              { type: "busy" as const, holder, tabId: targetTabId },
              { ...current, assignments },
            ] as const;
          }
        }
        if (!canReuseAssignedTab) {
          assignments.set(assignmentKey, {
            clientId: connection.clientId,
            connectionId: connection.connectionId,
            queue: connection.queue,
          });
        }

        const requestSequence = current.requestSequence;
        const requestId = `preview-${requestSequence}`;
        const selectorDiagnostics = selectorDiagnosticsFromInput(input.input);
        const context: PreviewAutomationRequestErrorContext = {
          operation: input.operation,
          environmentId: input.scope.environmentId,
          threadId: input.scope.thread.threadId,
          providerSessionId: input.scope.thread.providerSessionId,
          providerInstanceId: input.scope.thread.providerInstanceId,
          clientId: connection.clientId,
          connectionId: connection.connectionId,
          requestId,
          ...(targetTabId === undefined ? {} : { tabId: targetTabId }),
          timeoutMs,
          ...selectorDiagnostics,
        };
        const pending = new Map(current.pending);
        pending.set(requestId, { queue: connection.queue, deferred, context });
        // Claim the tab for exactly this request; settling it releases the claim.
        // Passive reads leave claims untouched.
        const holders =
          claimKey === undefined
            ? current.holders
            : new Map(current.holders).set(claimKey, {
                providerSessionId: input.scope.thread.providerSessionId,
                threadId: input.scope.thread.threadId,
                connectionId: connection.connectionId,
                requestId,
              });
        return [
          {
            type: "route" as const,
            connection,
            requestId,
            requestContext: context,
            requestSequence,
            driveKey: claimKey,
          },
          {
            ...current,
            assignments,
            holders,
            pending,
            requestSequence: current.requestSequence + 1,
          },
        ] as const;
      },
    );
    if (route.type === "no-host") {
      return yield* new PreviewAutomationNoAvailableHostError({
        operation: input.operation,
        environmentId: input.scope.environmentId,
        threadId: input.scope.thread.threadId,
        providerSessionId: input.scope.thread.providerSessionId,
        providerInstanceId: input.scope.thread.providerInstanceId,
      });
    }
    if (route.type === "busy") {
      return yield* new PreviewAutomationBusyError({
        operation: input.operation,
        environmentId: input.scope.environmentId,
        threadId: input.scope.thread.threadId,
        providerSessionId: input.scope.thread.providerSessionId,
        providerInstanceId: input.scope.thread.providerInstanceId,
        ...(route.tabId === undefined ? {} : { tabId: route.tabId }),
        holderProviderSessionId: route.holder.providerSessionId,
        ...(route.holder.threadId === undefined ? {} : { holderThreadId: route.holder.threadId }),
      });
    }
    const { connection, requestId, requestContext, requestSequence } = route;
    const { timeoutMs } = requestContext;
    input.onTargetTab?.(requestContext.tabId);
    // Releasing the tab claim here, rather than on a timer, is what lets a
    // competing session step in the moment this request settles — however it
    // settles, including interruption.
    const claimedKey = route.driveKey;
    const releaseRequest = SynchronizedRef.update(state, (next) => {
      const releasesClaim =
        claimedKey !== undefined && next.holders.get(claimedKey)?.requestId === requestId;
      if (!next.pending.has(requestId) && !releasesClaim) return next;
      const pending = new Map(next.pending);
      pending.delete(requestId);
      if (!releasesClaim) return { ...next, pending };
      const holders = new Map(next.holders);
      holders.delete(claimedKey);
      return { ...next, holders, pending };
    });
    const awaitResponse = Effect.fn("PreviewAutomationBroker.awaitResponse")(function* () {
      const offered = yield* SynchronizedRef.modifyEffect(state, (current) => {
        // Serialize generation checks and offers with queue closure; routes can outlive eviction.
        if (
          current.clients.get(connection.clientId)?.queue !== connection.queue ||
          !current.pending.has(requestId)
        ) {
          return Effect.succeed([false, current] as const);
        }
        return Queue.offer(connection.queue, {
          type: "request",
          connectionId: connection.connectionId,
          request: {
            requestId,
            threadId: input.scope.thread.threadId,
            tabId: requestContext.tabId,
            tabIdExplicit: input.tabId !== undefined,
            agentSessionId: hostAssignmentKey(input.scope),
            operation: input.operation,
            input: input.input,
            timeoutMs,
          },
        }).pipe(Effect.map((offered) => [offered, current] as const));
      });
      if (!offered) {
        const completion = yield* Deferred.poll(deferred);
        if (Option.isSome(completion)) {
          return (yield* completion.value) as A;
        }
        return yield* new PreviewAutomationRequestQueueClosedError(requestContext);
      }
      // The host enforces timeoutMs itself and reports its own timeout. Evicting
      // at the same instant races that reply, so wait past it before deciding
      // the host is unreachable.
      const isServerBrowser = connection.clientId === SERVER_BROWSER_AUTOMATION_CLIENT_ID;
      const expectsHostReply =
        input.disconnectOnTimeout !== false && input.updateCurrentTab !== false;
      const waitsForHostDeadline =
        expectsHostReply && (!isServerBrowser || input.operation === "snapshot");
      const evictsOnTimeout = expectsHostReply && !isServerBrowser;
      const result = yield* Deferred.await(deferred).pipe(
        Effect.timeoutOption(
          waitsForHostDeadline ? timeoutMs + PREVIEW_AUTOMATION_RESPONSE_GRACE_MS : timeoutMs,
        ),
      );
      return yield* Option.match(result, {
        // The enclosing operation owns the span for this inline handler.
        onNone: Effect.fnUntraced(function* () {
          // Never replay possibly applied actions; slow metadata reads must not evict the host.
          if (evictsOnTimeout) {
            yield* disconnect(connection.clientId, connection.queue, true);
          }
          return yield* new PreviewAutomationTimeoutError(requestContext);
        }),
        onSome: (value) => Effect.succeed(value as A),
      });
    });

    const assignmentKey = hostAssignmentKey(input.scope);
    const updateAssignment = (
      update: (assignment: HostAssignment, nextSequence: number) => HostAssignment,
    ) =>
      SynchronizedRef.update(state, (current) => {
        const assignment = current.assignments.get(assignmentKey);
        if (
          !assignment ||
          assignment.connectionId !== connection.connectionId ||
          assignment.queue !== connection.queue
        ) {
          return current;
        }
        const assignments = new Map(current.assignments);
        assignments.set(assignmentKey, update(assignment, current.requestSequence));
        return { ...current, assignments };
      });
    // The newest pick wins in any answer order; it also outdates every report asked before it landed.
    const rememberCurrentTab = (tabId: PreviewTabId | null) =>
      updateAssignment((assignment, nextSequence) => {
        const isPick =
          tabId !== null &&
          (input.operation === "open" ||
            (input.tabId !== undefined && input.operation !== "status"));
        const newest = isPick ? assignment.pickSequence : assignment.tabSequence;
        const goneAt = tabId === null ? undefined : assignment.goneTabs?.get(tabId);
        if (Math.max(newest ?? 0, goneAt ?? 0) > requestSequence) return assignment;
        return {
          ...assignment,
          tabId: tabId ?? undefined,
          ...(isPick
            ? { tabSequence: nextSequence, pickSequence: requestSequence }
            : { tabSequence: requestSequence }),
        };
      });
    const forgetTab = (tabId: PreviewTabId) =>
      updateAssignment((assignment, nextSequence) => ({
        ...assignment,
        goneTabs: new Map(assignment.goneTabs).set(tabId, nextSequence),
        ...(assignment.tabId === tabId ? { tabId: undefined } : {}),
      }));
    const result = yield* awaitResponse().pipe(
      Effect.ensuring(releaseRequest),
      Effect.catchTags({
        PreviewAutomationTabNotFoundError: Effect.fnUntraced(function* (error) {
          if (error.tabId === undefined) return yield* error;
          if (input.updateCurrentTab !== false) yield* forgetTab(error.tabId);
          if (input.tabId !== undefined) return yield* error;
          // The tab came from the assignment, so do not name it.
          const { tabId: _tabId, ...fields } = error;
          return yield* new PreviewAutomationTabNotFoundError({ ...fields, cause: error.cause });
        }),
      }),
    );
    if (input.updateCurrentTab === false) return result;
    const responseTabId = readResultTabId(result);
    const resultTabId = responseTabId === undefined ? input.tabId : responseTabId;
    if (
      requestContext.tabId !== undefined &&
      (input.operation === "close" || responseTabId === null)
    ) {
      // The tab is gone: it never becomes current again, and if it was current, none is.
      yield* forgetTab(requestContext.tabId);
    } else if (input.operation !== "close" && resultTabId !== undefined) {
      yield* rememberCurrentTab(resultTabId);
    }
    return result;
  });

  const readHold: PreviewAutomationBroker["Service"]["readHold"] = Effect.fn(
    "PreviewAutomationBroker.readHold",
  )(function* (request) {
    const current = yield* SynchronizedRef.get(state);
    const tabId = request.tabId ?? current.assignments.get(hostAssignmentKey(request.scope))?.tabId;
    // Without a resolved tab there is nothing another session could be holding:
    // the pre-tab claim key is the caller's own session.
    if (tabId === undefined) return undefined;
    const holder = current.holders.get(driveKey(request.scope, tabId));
    if (!holder || holder.providerSessionId === request.scope.thread.providerSessionId)
      return undefined;
    return { providerSessionId: holder.providerSessionId, threadId: holder.threadId };
  });

  return PreviewAutomationBroker.of({ connect, focusHost, respond, invoke, readHold });
}).pipe(Effect.withSpan("PreviewAutomationBroker.make"));

export const layer = Layer.effect(PreviewAutomationBroker, make);
