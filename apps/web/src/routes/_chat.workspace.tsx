import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadFamilies,
  useEnvironmentThread,
} from "../state/threads";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  useEnvironmentProviders,
} from "../state/environments";
import { environmentUnreachableAtom } from "../state/presentation";
import { shouldTypeToFocusComposer } from "../components/chat/composerFocusRedirect";
import { useAtomValue } from "@effect/atom-react";
import { useShallow } from "zustand/react/shallow";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { canSettle, effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthAccessReadScope } from "@t3tools/contracts/auth";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ArrowLeftIcon,
  BotIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  Columns3Icon,
  FolderOpenIcon,
  Grid2X2Icon,
  GripVerticalIcon,
  Maximize2Icon,
  Minimize2Icon,
  RotateCcwIcon,
  Rows3Icon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import {
  memo,
  useEffectEvent,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import { EmptyWorkspacePane } from "../components/EmptyWorkspacePane";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { ChatViewContent } from "../components/ChatView";
import { ChatHeader } from "../components/chat/ChatHeader";
import { openThreadFind } from "../components/chat/threadFindStore";
import {
  WorkspacePaneHeaderContext,
  WorkspacePaneNavigationContext,
} from "../workspacePaneNavigation";
import { WorkspaceUpdatePill } from "../components/sidebar/SidebarUpdatePill";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/ui/menu";
import { SidebarInset } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { resolveShortcutCommand } from "../keybindings";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { useThreadLoadFailure } from "../hooks/useOpenThreadFamily";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { useThreadPopout, useThreadPopoutStore } from "../threadPopoutStore";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { resolveThreadRouteRenderState } from "../threadRoutes";
import { resolveThreadSyncPhase } from "@t3tools/client-runtime/state/threads";
import {
  useEnvironmentBootstrapComplete,
  useAnyEnvironmentHiding,
  useQuietThreadShell,
  useThreadDetailExists,
  useThreadError,
  useProjects,
  useServerConfigs,
  useThreadRefs,
  useThreadShellExists,
  useVisibleThreadShells,
  useThreadStatus,
  useThreadTitle,
} from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { environmentAtomList, environmentIdsKey } from "../state/environmentAtomList";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../state/server";
import { profilesEnvironment } from "../state/profiles";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useClientSettings } from "../hooks/useSettings";
import { useDesktopFullscreen } from "../hooks/useDesktopFullscreen";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useScratchProject } from "../hooks/useScratchProject";
import { useLogicalProjectEnvironments } from "../hooks/useLogicalProjectEnvironments";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { useNowMinute } from "../hooks/useNowMinute";
import { useThreadActions } from "../hooks/useThreadActions";
import { mSource as m } from "gt-react";
import {
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  handOffDraftToAnotherWindow,
  useComposerDraftStore,
  type DraftId,
} from "../composerDraftStore";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScopeKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import {
  selectProjectWorkspaceLayout,
  useWorkspacePaneStore,
  WORKSPACE_PANE_COUNT,
  WORKSPACE_PANE_COUNTS,
  type WorkspacePaneCount,
  type WorkspacePaneIndex,
  type WorkspacePaneTarget,
} from "../workspacePaneStore";
import {
  buildDetachedBrowserWindowFeatures,
  findHoveredWorkspacePaneIndex,
  isPaneDragTargetIgnored,
  isPointOutsideWorkspaceWindow,
  PANE_DRAG_START_THRESHOLD_PX,
  type WorkspacePaneHitRect,
} from "../workspacePaneDrag";
import {
  resolveWorkspaceGridColumnCount,
  resolveWorkspaceGridLeadRowSpan,
} from "../workspacePaneLayout";
import {
  resolveWorkspaceDraftThreadRef,
  resolveWorkspacePaneHeaderProject,
} from "../workspacePaneTitle";
import {
  buildWorkspaceThreadPickerItems,
  createWorkspaceRunningSubagentsAtomFamily,
  isProfileOnlyWorkspaceProject,
  resolveWorkspaceProfileEnvironments,
  type WorkspaceRunningSubagent,
  type WorkspaceThreadPickerItem,
  type WorkspaceThreadPickerProfile,
} from "../workspacePaneThreadPicker";
import { focusThreadInOtherWindow, useOtherWindowOpenThreadKeys } from "../workspaceWindowSync";
import { cn } from "~/lib/utils";
import { newDraftId, newThreadId } from "../lib/utils";

const WORKSPACE_LAYOUT_OPTIONS = [
  ["grid", Grid2X2Icon, msg("Grid layout")],
  ["columns", Columns3Icon, msg("Column layout")],
  ["rows", Rows3Icon, msg("Row layout")],
] as const;

interface BeginWorkspacePaneDragInput {
  readonly event: ReactPointerEvent<HTMLDivElement>;
  readonly index: WorkspacePaneIndex;
  readonly rearrangeable: boolean;
  readonly detachable: boolean;
  readonly projectName: string | null;
  readonly title: string;
  readonly paneTarget: WorkspacePaneTarget | null;
}

interface ActiveWorkspacePaneDrag {
  readonly sourceIndex: WorkspacePaneIndex;
  readonly hoverTargetIndex: WorkspacePaneIndex | null;
  readonly detachingOutside: boolean;
  readonly projectName: string | null;
  readonly title: string;
  readonly initialClientX: number;
  readonly initialClientY: number;
}

// Panes are keyed by what they show, not by slot, so swapping two panes keeps
// their chat views, terminals, and previews mounted.
function workspacePaneRenderKey(target: WorkspacePaneTarget | null, index: number): string {
  if (target === null) return `empty:${index}`;
  return "draftId" in target ? `draft:${target.draftId}` : `thread:${scopedThreadKey(target)}`;
}

function findInPaneThread(threadRef: ScopedThreadRef) {
  openThreadFind(scopedThreadKey(threadRef));
}

function WorkspacePaneThreadTitle({
  threadRef,
  showActions = true,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly showActions?: boolean;
}) {
  const gt = useGT();
  const title = useThreadTitle(threadRef);
  const threadHidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom, (keys) =>
    keys.has(threadKey(threadRef)),
  );
  const canFind = useAtomValue(
    environmentPresentations.serverConfigsAtom,
    (configs) => configs.get(threadRef.environmentId)?.threadFind === true,
  );

  if (title === null || !showActions || threadHidden) {
    const displayTitle = title ?? gt`Loading thread…`;
    return (
      <Tooltip>
        <TooltipTrigger
          render={<span className="min-w-0 flex-1 truncate text-center text-foreground" />}
        >
          {displayTitle}
        </TooltipTrigger>
        <TooltipPopup side="bottom">{displayTitle}</TooltipPopup>
      </Tooltip>
    );
  }

  return (
    <ChatHeader
      paneTitleOnly
      activeThreadEnvironmentId={threadRef.environmentId}
      activeThreadId={threadRef.threadId}
      activeThreadTitle={title}
      isServerThread
      onFindInThread={canFind ? findInPaneThread : undefined}
    />
  );
}

function WorkspacePaneDraftTitle({ draftId }: { readonly draftId: DraftId }) {
  const draftSession = useComposerDraftStore((state) => state.getDraftSession(draftId));
  const threadRefs = useThreadRefs();
  const serverThreadRef = resolveWorkspaceDraftThreadRef(draftSession, threadRefs);

  return serverThreadRef ? (
    <WorkspacePaneThreadTitle threadRef={serverThreadRef} showActions={false} />
  ) : (
    <span className="min-w-0 flex-1 truncate text-center text-muted-foreground">
      <T>New thread</T>
    </span>
  );
}

function WorkspaceThreadPane({
  threadRef,
  focused,
  composerHandleRef,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly focused: boolean;
  readonly composerHandleRef: RefObject<ChatComposerHandle | null>;
}) {
  const bootstrapComplete = useEnvironmentBootstrapComplete(threadRef.environmentId);
  const serverThreadShellExists = useThreadShellExists(threadRef);
  const serverThreadDetailExists = useThreadDetailExists(threadRef);
  const serverThreadStatus = useThreadStatus(threadRef);
  const serverThreadSyncError = useThreadError(threadRef);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAnyEnvironmentHiding();
  const unlistedThreadDetail = useEnvironmentThread(
    serverThreadShellExists ? null : threadRef.environmentId,
    serverThreadShellExists ? null : threadRef.threadId,
  );
  const unlistedThread = Option.getOrNull(unlistedThreadDetail.data)?.thread;
  const lineage = unlistedThread?.lineage;
  const unlistedParentRef =
    lineage && !isListedThreadLineage(lineage) && lineage.parentThreadId !== null
      ? scopeThreadRef(
          lineage.parentEnvironmentId ?? threadRef.environmentId,
          lineage.parentThreadId,
        )
      : (unlistedThread?.delegatedFrom ?? null);
  const unlistedParentKey = unlistedParentRef === null ? null : threadKey(unlistedParentRef);
  const unlistedParent = useQuietThreadShell(unlistedParentRef);
  const threadHidden = hiddenKeys.has(threadKey(threadRef));
  const offShellBlocked =
    hidingAnywhere &&
    !serverThreadShellExists &&
    (unlistedParentKey === null || unlistedParent === null || hiddenKeys.has(unlistedParentKey));
  const [retainFamily, setRetainFamily] = useState(false);
  if (bootstrapComplete && !serverThreadShellExists && !offShellBlocked && !retainFamily) {
    setRetainFamily(true);
  }
  const { environmentId, threadId } = threadRef;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retains the opened off-shell thread while the pane is mounted
  useEffect(() => {
    if (retainFamily && !threadHidden) {
      return threadFamilies.mount(appAtomRegistry, environmentId, threadId);
    }
  }, [environmentId, threadId, retainFamily, threadHidden]);

  const environmentUnreachable = useAtomValue(environmentUnreachableAtom(threadRef.environmentId));
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: serverThreadShellExists || serverThreadDetailExists,
    serverThreadDeleted: serverThreadStatus === "deleted",
    unlistedThreadDetail,
    draftThreadExists: false,
    environmentUnreachable,
  });
  const loadFailure = useThreadLoadFailure(threadRef, renderState, unlistedThreadDetail.error);
  const resolveError = useMessages();
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const threadSyncPhase = resolveThreadSyncPhase({
    detailExists: serverThreadDetailExists,
    shellExists: serverThreadShellExists,
    status: serverThreadStatus,
    hasError: serverThreadSyncError !== null,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops queued file inserts after the environment confirms the thread is missing
  useEffect(() => {
    if (renderState === "missing") {
      useSidebarPendingFileDropStore
        .getState()
        .clearPendingFileDropsForThread({ environmentId, threadId });
    }
  }, [environmentId, threadId, renderState]);

  if (
    threadHidden ||
    (offShellBlocked && unlistedThread !== undefined && !environmentUnreachable) ||
    renderState === "missing"
  ) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs text-muted-foreground">
        <T>This thread is no longer available. Clear the pane and choose another thread.</T>
      </div>
    );
  }

  if (renderState === "unreachable" || (offShellBlocked && environmentUnreachable)) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="space-y-1">
          <div className="text-sm font-medium text-foreground">
            <T>Thread unavailable</T>
          </div>
          <div className="text-xs text-muted-foreground">
            <T>This thread is on an environment this app is not connected to.</T>
          </div>
        </div>
        <Button render={<Link to="/settings/connections" />} size="sm">
          <T>Open Environments</T>
        </Button>
      </div>
    );
  }

  if (!offShellBlocked && loadFailure !== null)
    return (
      <div className="m-auto text-center">
        <T>Could not load this thread</T>
        <p>{threadErrorText(loadFailure, resolveError)}</p>
      </div>
    );
  if (!offShellBlocked && poppedOut) return <PoppedOutThreadState threadRef={threadRef} />;
  if (offShellBlocked || (renderState === "loading" && !serverThreadShellExists)) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
        <T>Loading thread…</T>
      </div>
    );
  }

  return (
    <ChatViewContent
      environmentId={threadRef.environmentId}
      threadId={threadRef.threadId}
      routeKind="server"
      threadSyncPhase={threadSyncPhase}
      reserveTitleBarControlInset={false}
      embeddedPane
      isPaneFocused={focused}
      composerHandleRef={composerHandleRef}
    />
  );
}

function WorkspaceDraftPane({
  workspaceKey,
  index,
  draftId,
  focused,
  composerHandleRef,
}: {
  readonly workspaceKey: string;
  readonly index: WorkspacePaneIndex;
  readonly draftId: DraftId;
  readonly focused: boolean;
  readonly composerHandleRef: RefObject<ChatComposerHandle | null>;
}) {
  const draftSession = useComposerDraftStore((state) => state.getDraftSession(draftId));
  const draftRedirect = useComposerDraftStore((state) => state.getPromotedDraftRedirect(draftId));
  const retainDraftThread = useComposerDraftStore((state) => state.retainDraftThread);
  const releaseDraftThread = useComposerDraftStore((state) => state.releaseDraftThread);
  const assignThread = useWorkspacePaneStore((state) => state.assignThread);
  const clearPane = useWorkspacePaneStore((state) => state.clearPane);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retains the pane draft while mounted and releases it on unmount
  useEffect(() => {
    retainDraftThread(draftId);
    return () => releaseDraftThread(draftId);
  }, [draftId, releaseDraftThread, retainDraftThread]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a restored pane whose draft no longer exists after storage hydration
  useEffect(() => {
    if (draftSession || !useComposerDraftStore.persist.hasHydrated()) return;
    if (draftRedirect) assignThread(workspaceKey, draftRedirect, index);
    else clearPane(workspaceKey, index);
  }, [assignThread, clearPane, draftRedirect, draftSession, index, workspaceKey]);

  if (!draftSession) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
        <T>Restoring composer…</T>
      </div>
    );
  }

  return (
    <ChatViewContent
      draftId={draftId}
      environmentId={draftSession.environmentId}
      threadId={draftSession.threadId}
      routeKind="draft"
      reserveTitleBarControlInset={false}
      embeddedPane
      isPaneFocused={focused}
      composerHandleRef={composerHandleRef}
    />
  );
}

const workspaceRunningSubagentsAtom = createWorkspaceRunningSubagentsAtomFamily({
  threads: environmentThreadShells.threadShellsAtom,
  remoteSubagents: (ref) =>
    Atom.map(
      environmentThreadDetails.threadAtom(ref),
      (thread) => thread?.projection.subagents ?? [],
    ).pipe(Atom.setIdleTTL(0)),
});

function RunningSubagentProviderIcon({ agent }: { readonly agent: WorkspaceRunningSubagent }) {
  const providers = useEnvironmentProviders();
  const instanceId = agent.providerInstanceId;
  const provider = providers
    .get(agent.environmentId)
    ?.find((candidate) => candidate.instanceId === instanceId);
  if (!provider) return <BotIcon className="size-3.5 shrink-0" aria-hidden />;
  return (
    <span
      className="inline-flex shrink-0"
      role="img"
      aria-label={provider.displayName ?? provider.driver}
    >
      <ProviderInstanceIcon
        driverKind={provider.driver}
        displayName={provider.displayName ?? provider.driver}
        acpRegistryIconUrl={provider.iconUrl}
        iconClassName="size-3.5"
      />
    </span>
  );
}

const RUNNING_SUBAGENTS_PILL_CLASS =
  "inline-flex h-5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-info/25 bg-info/10 px-2 text-2xs font-medium text-info-foreground outline-none transition-colors hover:bg-info/15 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:border-info/30 dark:bg-info/15 dark:hover:bg-info/20";

const WorkspacePaneRunningSubagents = memo(function WorkspacePaneRunningSubagents({
  threadRef,
  openRelated,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly openRelated: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const runningSubagents = useAtomValue(workspaceRunningSubagentsAtom(threadRef));
  return runningSubagents.length === 1 ? (
    <button
      type="button"
      className={RUNNING_SUBAGENTS_PILL_CLASS}
      aria-label={gt`Open running agent: ${{ agentTitle: runningSubagents[0]!.title }}`}
      onClick={() => {
        const agent = runningSubagents[0]!;
        openRelated(scopeThreadRef(agent.environmentId, agent.id));
      }}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden />
      <RunningSubagentProviderIcon agent={runningSubagents[0]!} />
      <T>1 running</T>
    </button>
  ) : runningSubagents.length > 1 ? (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" className={RUNNING_SUBAGENTS_PILL_CLASS} />}
        aria-label={gt`{count, plural, one {${{ count: runningSubagents.length }} running agent} other {${{ count: runningSubagents.length }} running agents}}`}
      >
        <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden />
        <T>
          <Var>{runningSubagents.length}</Var> running
        </T>
        <ChevronDownIcon className="size-3" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <T>Running agents</T>
          </DropdownMenuLabel>
          {runningSubagents.map((agent) => (
            <DropdownMenuItem
              key={scopedThreadKey(scopeThreadRef(agent.environmentId, agent.id))}
              onClick={() => openRelated(scopeThreadRef(agent.environmentId, agent.id))}
            >
              <RunningSubagentProviderIcon agent={agent} />
              <span className="truncate">{agent.title}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
});

/** Its own component so the minute tick re-renders one button instead of the whole pane. */
const WorkspacePaneSettleButton = memo(function WorkspacePaneSettleButton({
  workspaceKey,
  index,
  threadRef,
  settleThread,
}: {
  readonly workspaceKey: string;
  readonly index: WorkspacePaneIndex;
  readonly threadRef: ScopedThreadRef;
  readonly settleThread: ReturnType<typeof useThreadActions>["settleThread"];
}) {
  const gt = useGT();
  const settleLabel = gt`Settle thread and clear pane`;
  const clearPane = useWorkspacePaneStore((state) => state.clearPane);
  const threadShell = useQuietThreadShell(threadRef);
  const [settling, setSettling] = useState(false);
  const now = useNowMinute();
  const settleAvailable = threadShell !== null && canSettle(threadShell, { now });
  const finishThread = async () => {
    if (settling) return;
    setSettling(true);
    const result = await settleThread(threadRef);
    setSettling(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not finish thread")),
          description:
            error instanceof Error ? error.message : m(msg("The thread was not settled.")),
        }),
      );
      return;
    }
    clearPane(workspaceKey, index);
  };

  return (
    <Button
      size="icon-micro"
      variant="ghost"
      aria-label={settleLabel}
      title={settleAvailable ? settleLabel : gt`Thread still needs attention`}
      disabled={settling || !settleAvailable}
      onClick={() => void finishThread()}
    >
      <CircleCheckIcon className="size-3" />
    </Button>
  );
});

/** Used only where the choices show, since every pane has a project menu and most are closed. */
function useWorkspacePaneProjectChoices(
  projects: readonly SidebarProjectSnapshot[],
  profileEnvironments: readonly WorkspaceThreadPickerProfile[],
) {
  const hiddenPickerProjectKeys = useWorkspacePaneStore((state) => state.hiddenPickerProjectKeys);
  const environments = useLogicalProjectEnvironments(
    projects.find((project) => project.isScratch) ?? null,
    true,
  );
  const hiddenKeys = new Set(hiddenPickerProjectKeys);
  const profileEnvironmentIds = new Set(
    profileEnvironments.map((profile) => profile.environmentId),
  );
  // Archived and collaborator-profile-only projects stay out of the main project menu.
  const pickable = pickableProjectGroups(projects).filter(
    (project) => !isProfileOnlyWorkspaceProject(project, profileEnvironmentIds),
  );
  return {
    menuProjects: pickable.filter(
      (project) => project.isScratch || !hiddenKeys.has(project.projectKey),
    ),
    hiddenMenuProjects: pickable.filter(
      (project) => !project.isScratch && hiddenKeys.has(project.projectKey),
    ),
    scratchEnvironments: environments.filter(
      (environment) => !profileEnvironmentIds.has(environment.environmentId),
    ),
  };
}

function WorkspacePaneProjectMenu({
  projects,
  profileEnvironments,
  headerProjectKey,
  onSelectProject,
  onNewThread,
  onClearProject,
  onAddProject,
}: {
  readonly projects: readonly SidebarProjectSnapshot[];
  readonly profileEnvironments: readonly WorkspaceThreadPickerProfile[];
  readonly headerProjectKey: string | null;
  readonly onSelectProject: (projectRef: ScopedProjectRef) => void;
  readonly onNewThread: (
    project: SidebarProjectSnapshot | null,
    environmentId?: EnvironmentId,
  ) => Promise<void>;
  readonly onClearProject: (() => void) | null;
  readonly onAddProject: () => void;
}) {
  const gt = useGT();
  const setPickerProjectHidden = useWorkspacePaneStore((state) => state.setPickerProjectHidden);
  const { menuProjects, hiddenMenuProjects, scratchEnvironments } = useWorkspacePaneProjectChoices(
    projects,
    profileEnvironments,
  );
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>
          <T>Project for this pane</T>
        </DropdownMenuLabel>
        {!menuProjects.some((project) => project.isScratch) ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <T>No project</T>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  <T>New thread on</T>
                </DropdownMenuLabel>
                {scratchEnvironments.map((environment) => (
                  <DropdownMenuItem
                    key={environment.environmentId}
                    disabled={environment.disabledReason !== undefined}
                    onClick={() => void onNewThread(null, environment.environmentId)}
                  >
                    <EnvironmentMachineIcon
                      kind={environment.machine}
                      className="size-4 shrink-0"
                    />
                    {environment.label}
                    {environment.disabledReason ? (
                      <span className="text-muted-foreground">{environment.disabledReason}</span>
                    ) : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {menuProjects.map((project) =>
          project.isScratch ? (
            <DropdownMenuSub key={project.projectKey}>
              <DropdownMenuSubTrigger>
                <ProjectFavicon project={project} className="size-4 shrink-0" />
                {project.displayName}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() =>
                      onSelectProject(scopeProjectRef(project.environmentId, project.id))
                    }
                  >
                    <T>Browse threads</T>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>
                    <T>New thread on</T>
                  </DropdownMenuLabel>
                  {scratchEnvironments.map((environment) => (
                    <DropdownMenuItem
                      key={environment.environmentId}
                      disabled={environment.disabledReason !== undefined}
                      onClick={() => void onNewThread(project, environment.environmentId)}
                    >
                      <EnvironmentMachineIcon
                        kind={environment.machine}
                        className="size-4 shrink-0"
                      />
                      {environment.label}
                      {environment.disabledReason ? (
                        <span className="text-muted-foreground">{environment.disabledReason}</span>
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem
              key={project.projectKey}
              className="group"
              render={
                <div
                  className={
                    project.projectKey === headerProjectKey ? "bg-foreground/[0.08]" : undefined
                  }
                />
              }
              onClick={() => onSelectProject(scopeProjectRef(project.environmentId, project.id))}
              onKeyDown={(event) => {
                if (event.key !== "Delete" && event.key !== "Backspace") return;
                event.preventDefault();
                setPickerProjectHidden(project.projectKey, true);
              }}
            >
              <ProjectFavicon project={project} className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{project.displayName}</span>
                <span className="block truncate text-2xs text-muted-foreground">
                  {project.workspaceRoot}
                </span>
              </span>
              <button
                type="button"
                tabIndex={-1}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground group-data-highlighted:opacity-100 pointer-coarse:opacity-100"
                aria-label={gt`Hide ${{ projectName: project.displayName }} from this list`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setPickerProjectHidden(project.projectKey, true);
                }}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      {hiddenMenuProjects.length > 0 ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <T>
              Hidden projects (<Var>{hiddenMenuProjects.length}</Var>)
            </T>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-72">
            {hiddenMenuProjects.map((project) => (
              <DropdownMenuItem
                key={project.projectKey}
                onClick={() => onSelectProject(scopeProjectRef(project.environmentId, project.id))}
              >
                <ProjectFavicon project={project} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{project.displayName}</span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {project.workspaceRoot}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {onClearProject ? (
        <DropdownMenuItem onClick={onClearProject}>
          <T>Clear project</T>
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={onAddProject}>
        <FolderOpenIcon />
        <T>Add project or directory…</T>
      </DropdownMenuItem>
    </>
  );
}

const WorkspacePane = memo(function WorkspacePane({
  workspaceKey,
  index,
  paneTarget,
  projectKey,
  projects,
  profileEnvironments,
  focused,
  maximized,
  rearrangeable,
  detachable,
  draggingPane,
  detachingPane,
  paneDropActive,
  leadPaneRowSpan,
  composerHandleRef,
  settleThread,
  onHeaderPointerDown,
}: {
  readonly workspaceKey: string;
  readonly index: WorkspacePaneIndex;
  readonly paneTarget: WorkspacePaneTarget | null;
  readonly projectKey: string | null;
  readonly projects: readonly SidebarProjectSnapshot[];
  readonly profileEnvironments: readonly WorkspaceThreadPickerProfile[];
  readonly focused: boolean;
  readonly maximized: boolean;
  readonly rearrangeable: boolean;
  readonly detachable: boolean;
  readonly draggingPane: boolean;
  readonly detachingPane: boolean;
  readonly paneDropActive: boolean;
  readonly leadPaneRowSpan: number;
  readonly composerHandleRef: RefObject<ChatComposerHandle | null>;
  readonly settleThread: ReturnType<typeof useThreadActions>["settleThread"];
  readonly onHeaderPointerDown: (input: BeginWorkspacePaneDragInput) => void;
}) {
  const gt = useGT();
  const paneNumber = index + 1;
  const backLabel = gt`Back in pane`;
  const maximizeLabel = maximized ? gt`Restore pane` : gt`Maximize pane`;
  const removeLabel = gt`Remove from pane. Thread keeps running`;
  const openRelatedThread = useWorkspacePaneStore((state) => state.openRelatedThread);
  const goBack = useWorkspacePaneStore((state) => state.goBack);
  const canGoBack = useWorkspacePaneStore(
    (state) =>
      (selectProjectWorkspaceLayout(state, workspaceKey).backStacks?.[index]?.length ?? 0) > 0,
  );
  const openRelated = useStableCallback((threadRef: ScopedThreadRef) => {
    openRelatedThread(workspaceKey, threadRef, index);
  });
  const focusPane = useWorkspacePaneStore((state) => state.focusPane);
  const clearPane = useWorkspacePaneStore((state) => state.clearPane);
  const setPaneProject = useWorkspacePaneStore((state) => state.setPaneProject);
  const assignThread = useWorkspacePaneStore((state) => state.assignThread);
  const assignDraft = useWorkspacePaneStore((state) => state.assignDraft);
  const toggleMaximize = useWorkspacePaneStore((state) => state.toggleMaximize);
  const setPickerProjectHidden = useWorkspacePaneStore((state) => state.setPickerProjectHidden);
  const handleNewThread = useNewThreadHandler();
  const { openScratchProject } = useScratchProject();
  const [pendingProjectRef, setPendingProjectRef] = useState<ScopedProjectRef | null>(null);
  const [headerControls, setHeaderControls] = useState<HTMLDivElement | null>(null);
  const draftRequestVersionRef = useRef(0);
  const serverThreadRef = paneTarget && "threadId" in paneTarget ? paneTarget : null;
  const serverThreadShell = useQuietThreadShell(serverThreadRef);
  const draftId = paneTarget && "draftId" in paneTarget ? paneTarget.draftId : null;
  const draftProjectEnvironmentId = useComposerDraftStore((state) =>
    draftId ? (state.getDraftSession(draftId)?.environmentId ?? null) : null,
  );
  const draftProjectId = useComposerDraftStore((state) =>
    draftId ? (state.getDraftSession(draftId)?.projectId ?? null) : null,
  );
  const canDragHeader = rearrangeable || detachable;
  const dragTitle = serverThreadShell
    ? serverThreadShell.title
    : paneTarget && "draftId" in paneTarget
      ? gt`New thread`
      : gt`Pane ${{ paneNumber }}`;
  const targetProjectRef = serverThreadShell
    ? scopeProjectRef(serverThreadShell.environmentId, serverThreadShell.projectId)
    : draftProjectEnvironmentId !== null && draftProjectId !== null
      ? scopeProjectRef(draftProjectEnvironmentId, draftProjectId)
      : null;
  const openFreshDraft = useStableCallback((projectRef: ScopedProjectRef) => {
    const requestVersion = ++draftRequestVersionRef.current;
    const freshDraft = { draftId: newDraftId(), threadId: newThreadId() };
    void handleNewThread(projectRef, { navigate: false, freshDraft }).then((opened) => {
      if (draftRequestVersionRef.current === requestVersion && opened) {
        assignDraft(workspaceKey, opened.draftId, index);
      }
    });
  });
  const selectProject = useStableCallback((projectRef: ScopedProjectRef) => {
    draftRequestVersionRef.current += 1;
    const project = projects.find((candidate) =>
      candidate.memberProjectRefs.some(
        (member) =>
          member.environmentId === projectRef.environmentId &&
          member.projectId === projectRef.projectId,
      ),
    );
    if (!project) {
      setPendingProjectRef(projectRef);
      return;
    }
    setPendingProjectRef(null);
    // Choosing a hidden project, including re-adding its directory, puts it
    // back in the pane project menu.
    setPickerProjectHidden(project.projectKey, false);
    setPaneProject(workspaceKey, index, project.projectKey);
  });
  const openProjectPicker = useStableCallback(() =>
    openCommandPalette({ open: "add-local-project", onProjectSelected: selectProject }),
  );
  const clearProject = useStableCallback(() => setPaneProject(workspaceKey, index, null));
  const selectedProject = (() =>
    projects.find((project) => project.projectKey === projectKey) ?? null)();
  const headerProject = resolveWorkspacePaneHeaderProject({
    projects,
    selectedProjectKey: projectKey,
    targetProjectRef,
  });
  const resolvePendingProject = useEffectEvent(() => {
    if (pendingProjectRef) selectProject(pendingProjectRef);
  });
  const pendingProjectReady =
    pendingProjectRef !== null &&
    projects.some((project) =>
      project.memberProjectRefs.some(
        (member) =>
          member.environmentId === pendingProjectRef.environmentId &&
          member.projectId === pendingProjectRef.projectId,
      ),
    );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes the asynchronous project selection after its projection arrives
  useEffect(() => {
    if (pendingProjectReady) resolvePendingProject();
  }, [pendingProjectReady]);

  const startNewThread = useStableCallback(
    async (project: SidebarProjectSnapshot | null, environmentId?: EnvironmentId) => {
      const requestVersion = ++draftRequestVersionRef.current;
      const destination =
        (!project || project.isScratch) && environmentId
          ? await openScratchProject(environmentId)
          : project;
      if (!destination || draftRequestVersionRef.current !== requestVersion) return;
      const projectRef = scopeProjectRef(destination.environmentId, destination.id);
      selectProject(projectRef);
      openFreshDraft(projectRef);
    },
  );
  const openExistingThread = useStableCallback((thread: WorkspaceThreadPickerItem) => {
    draftRequestVersionRef.current += 1;
    if (focusThreadInOtherWindow(thread.threadRef, workspaceKey)) return;
    if (
      thread.paneIndex === null &&
      !profileEnvironments.some(
        (profile) => profile.environmentId === thread.threadRef.environmentId,
      )
    ) {
      setPaneProject(workspaceKey, index, thread.projectKey);
    }
    assignThread(workspaceKey, thread.threadRef, index);
  });
  const handleClearPane = useStableCallback(() => {
    // Invalidate a project selection that is still preparing its draft so it
    // cannot repopulate the pane after the user clears it.
    draftRequestVersionRef.current += 1;
    clearPane(workspaceKey, index);
  });

  return (
    <section
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden border bg-background",
        focused ? "z-10 border-primary ring-1 ring-primary/50" : "border-border",
      )}
      style={{
        order: index,
        gridRow: index === 0 && leadPaneRowSpan > 1 ? `span ${leadPaneRowSpan}` : undefined,
      }}
      aria-label={gt`Workspace pane ${{ paneNumber }}`}
      data-workspace-pane={index}
      data-focused={focused ? "true" : "false"}
      onDropCapture={(event) => {
        if (
          !event.dataTransfer.types.includes("Files") ||
          event.dataTransfer.files.length === 0 ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return;
        const composer = composerHandleRef.current;
        if (!composer) return;
        // External drops do not press the pane. Select it before attachment
        // processing so typing cannot be redirected to the previous composer.
        focusPane(workspaceKey, index);
        composer.focusAtEnd();
      }}
      onPointerDownCapture={(event) => {
        // Portaled browser chrome belongs to its thread, but dragging it must
        // not select that thread's pane or redirect composer keyboard input.
        if (event.target instanceof Element && event.target.closest("[data-preview-mini-player]"))
          return;
        focusPane(workspaceKey, index);
      }}
    >
      {paneDropActive ? (
        <div
          className="pointer-events-none absolute inset-0 z-50 border-2 border-primary bg-primary/10"
          aria-hidden
        />
      ) : null}
      {detachingPane ? (
        <div
          className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-primary/70 bg-background/80 backdrop-blur-xs"
          aria-hidden
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary shadow-sm">
            <SquareArrowOutUpRightIcon className="size-3.5 shrink-0" />
            <T>Release to open in new window</T>
          </div>
        </div>
      ) : null}
      <div
        data-workspace-pane-header
        className={cn(
          "flex h-7 shrink-0 items-center border-b px-2 text-2xs font-medium select-none",
          focused
            ? "border-primary/40 bg-primary/[0.07] text-foreground"
            : "border-border bg-muted/30 text-muted-foreground",
          canDragHeader && "cursor-grab active:cursor-grabbing",
          draggingPane && "opacity-60",
        )}
        onPointerDown={(event) => {
          if (!canDragHeader) return;
          onHeaderPointerDown({
            event,
            index,
            rearrangeable,
            detachable,
            projectName: headerProject?.displayName ?? null,
            title: dragTitle,
            paneTarget,
          });
        }}
        onDoubleClick={() => toggleMaximize(workspaceKey, index)}
      >
        {canDragHeader ? (
          <Tooltip>
            <TooltipTrigger render={<span className="-ml-1 flex shrink-0 items-center" />}>
              <GripVerticalIcon className="size-3 text-muted-foreground/60" aria-hidden />
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              {rearrangeable ? (
                <T>Drag to swap panes, or drag outside the window to open in a new window</T>
              ) : (
                <T>Drag outside the window to open in a new window</T>
              )}
            </TooltipPopup>
          </Tooltip>
        ) : null}
        {paneTarget === null ? (
          <span className="px-1 text-muted-foreground">
            <T>
              Pane <Var>{paneNumber}</Var>
            </T>
          </span>
        ) : projects.length === 0 ? (
          <button
            type="button"
            data-workspace-pane-no-drag
            className="flex h-5 min-w-0 max-w-[45%] items-center gap-1.5 truncate rounded px-1.5 text-left text-2xs text-foreground outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={openProjectPicker}
          >
            <FolderOpenIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">
              <T>Choose project</T>
            </span>
          </button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="flex h-5 min-w-0 max-w-[45%] items-center gap-1 rounded px-1.5 text-left text-2xs text-foreground outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              aria-label={gt`Change project for pane ${{ paneNumber }}`}
            >
              {headerProject ? (
                <ProjectFavicon project={headerProject} className="size-3 shrink-0" />
              ) : null}
              <span className="truncate">
                {headerProject?.displayName ?? <T>Choose project</T>}
              </span>
              <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              <WorkspacePaneProjectMenu
                projects={projects}
                profileEnvironments={profileEnvironments}
                headerProjectKey={headerProject?.projectKey ?? null}
                onSelectProject={selectProject}
                onNewThread={startNewThread}
                onClearProject={projectKey !== null ? clearProject : null}
                onAddProject={openProjectPicker}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {paneTarget ? (
          <span className="mx-1 shrink-0 text-border" aria-hidden>
            /
          </span>
        ) : null}
        {paneTarget && "threadId" in paneTarget ? (
          <WorkspacePaneThreadTitle threadRef={paneTarget} />
        ) : paneTarget ? (
          <WorkspacePaneDraftTitle draftId={paneTarget.draftId} />
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        <div className="ml-auto flex items-center gap-0.5" data-workspace-pane-no-drag>
          <div ref={setHeaderControls} className="flex shrink-0 items-center" />
          {serverThreadRef ? (
            <WorkspacePaneRunningSubagents threadRef={serverThreadRef} openRelated={openRelated} />
          ) : null}
          {canGoBack ? (
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={backLabel}
              title={backLabel}
              onClick={() => goBack(workspaceKey, index)}
            >
              <ArrowLeftIcon className="size-3" />
            </Button>
          ) : null}
          {serverThreadRef ? (
            <WorkspacePaneSettleButton
              workspaceKey={workspaceKey}
              index={index}
              threadRef={serverThreadRef}
              settleThread={settleThread}
            />
          ) : null}
          <Button
            size="icon-micro"
            variant="ghost"
            aria-label={maximizeLabel}
            title={maximizeLabel}
            onClick={() => toggleMaximize(workspaceKey, index)}
          >
            {maximized ? (
              <Minimize2Icon className="size-3" />
            ) : (
              <Maximize2Icon className="size-3" />
            )}
          </Button>
          {paneTarget ? (
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={removeLabel}
              title={removeLabel}
              onClick={handleClearPane}
            >
              <XIcon className="size-3" />
            </Button>
          ) : null}
        </div>
      </div>
      <WorkspacePaneNavigationContext value={openRelated}>
        <WorkspacePaneHeaderContext value={headerControls}>
          {paneTarget && "draftId" in paneTarget ? (
            <WorkspaceDraftPane
              workspaceKey={workspaceKey}
              index={index}
              draftId={paneTarget.draftId}
              focused={focused}
              composerHandleRef={composerHandleRef}
            />
          ) : paneTarget ? (
            <WorkspaceThreadPane
              threadRef={paneTarget}
              focused={focused}
              composerHandleRef={composerHandleRef}
            />
          ) : (
            <WorkspacePaneThreadBrowser
              workspaceKey={workspaceKey}
              projectGroups={projects}
              profiles={profileEnvironments}
              onShowAll={clearProject}
              onHideProject={(project) => {
                setPickerProjectHidden(project.projectKey, true);
                if (project.projectKey === projectKey) setPaneProject(workspaceKey, index, null);
              }}
              selectedProjectKey={selectedProject?.projectKey ?? null}
              onSelectProject={(project) =>
                selectProject(scopeProjectRef(project.environmentId, project.id))
              }
              onAddProject={openProjectPicker}
              onNewThread={startNewThread}
              onNewProfileThread={openFreshDraft}
              onSelectThread={openExistingThread}
            />
          )}
        </WorkspacePaneHeaderContext>
      </WorkspacePaneNavigationContext>
    </section>
  );
});

const workspaceScheduledTasksAtom = environmentAtomList(
  "web-workspace-scheduled-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

const workspaceScheduledThreadKeysAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    const threadKeys = new Set<string>();
    const queries = get(workspaceScheduledTasksAtom(environmentIds));
    (environmentIds.split("\n") as EnvironmentId[]).forEach((environmentId, index) => {
      const query = queries[index];
      const data = query ? AsyncResult.getOrElse(query, () => null) : null;
      for (const task of data?.tasks ?? []) {
        if (task.threadId !== null) {
          threadKeys.add(scopedThreadKey(scopeThreadRef(environmentId, task.threadId)));
        }
      }
    });
    return threadKeys;
  }).pipe(Atom.withLabel(`web-workspace-scheduled-thread-keys:${environmentIds}`)),
);

function useScheduledThreadKeys(): ReadonlySet<string> {
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigs = useServerConfigs();
  return useAtomValue(
    workspaceScheduledThreadKeysAtom(
      environmentIdsKey(
        connectedEnvironmentIds.filter((environmentId) => serverConfigs.has(environmentId)),
      ),
    ),
  );
}

function useWorkspaceThreadPickerItems(
  workspaceKey: string,
  projects: readonly SidebarProjectSnapshot[],
  profiles: readonly WorkspaceThreadPickerProfile[],
) {
  const threads = useVisibleThreadShells();
  const environments = useEnvironmentIdentities();
  const serverConfigs = useServerConfigs();
  const scheduledThreadKeys = useScheduledThreadKeys();
  const now = `${useNowMinute()}:00.000Z`;
  // Only what the visible panes show: focusing or dragging a pane leaves this list alone.
  const paneTargets = useWorkspacePaneStore(
    useShallow((state) => {
      const { panes, paneCount } = selectProjectWorkspaceLayout(state, workspaceKey);
      return panes.slice(0, paneCount);
    }),
  );
  const otherWindowOpenThreadKeys = useOtherWindowOpenThreadKeys();
  const popouts = useThreadPopoutStore((state) => state.popouts);
  const externalOpenThreadKeys =
    popouts.length === 0
      ? otherWindowOpenThreadKeys
      : new Set([...otherWindowOpenThreadKeys, ...popouts.map((popout) => popout.key)]);
  const settledThreadKeys = new Set(
    threads.flatMap((thread) => {
      const capabilities = serverConfigs.get(thread.environmentId)?.environment.capabilities;
      if (capabilities?.threadSettlement !== true) return [];
      if (capabilities.threadSnooze === true && effectiveSnoozed(thread, { now })) return [];
      return thread.settledOverride === "settled"
        ? [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))]
        : [];
    }),
  );
  const environmentLabels = new Map([
    ...environments.map(({ environmentId, label }) => [environmentId, label] as const),
    ...profiles.map(({ environmentId, label }) => [environmentId, label] as const),
  ]);
  return buildWorkspaceThreadPickerItems({
    threads,
    projects,
    paneTargets,
    otherWindowOpenThreadKeys: externalOpenThreadKeys,
    environmentLabels,
    settledThreadKeys,
    scheduledThreadKeys,
  });
}

function WorkspacePaneThreadBrowser({
  workspaceKey,
  projectGroups,
  profiles,
  ...props
}: Omit<
  ComponentProps<typeof EmptyWorkspacePane>,
  "threads" | "projects" | "hiddenProjects" | "scratchEnvironments" | "profiles"
> & {
  readonly workspaceKey: string;
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly profiles: readonly WorkspaceThreadPickerProfile[];
}) {
  const threads = useWorkspaceThreadPickerItems(workspaceKey, projectGroups, profiles);
  const { menuProjects, hiddenMenuProjects, scratchEnvironments } = useWorkspacePaneProjectChoices(
    projectGroups,
    profiles,
  );
  return (
    <EmptyWorkspacePane
      {...props}
      threads={threads}
      projects={menuProjects}
      hiddenProjects={hiddenMenuProjects}
      profiles={profiles}
      scratchEnvironments={scratchEnvironments}
    />
  );
}

function useWorkspaceProfiles(): readonly WorkspaceThreadPickerProfile[] {
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverConfigs = useServerConfigs();
  const environmentIdentities = useEnvironmentIdentities();
  const canReadProfiles = useEnvironmentScope(primaryEnvironmentId, AuthAccessReadScope);
  const primaryProfilesDisabled =
    primaryEnvironmentId !== null &&
    serverConfigs.get(primaryEnvironmentId)?.managedPolicy?.limits?.profiles === false;
  const managedProfilesQuery = useEnvironmentQuery(
    primaryEnvironmentId !== null && canReadProfiles && !primaryProfilesDisabled
      ? profilesEnvironment.list({ environmentId: primaryEnvironmentId, input: {} })
      : null,
  );
  return resolveWorkspaceProfileEnvironments({
    primaryEnvironmentId,
    managedProfiles: managedProfilesQuery.data?.profiles ?? [],
    serverConfigs,
    environmentLabels: new Map(
      environmentIdentities.map((environment) => [environment.environmentId, environment.label]),
    ),
    projects,
  });
}

/**
 * A hook of its own so the compiler can cache the list: inlined in the workspace it is rebuilt,
 * and every pane re-renders, on each focus change and drag.
 */
function useWorkspaceProjectGroups(): readonly SidebarProjectSnapshot[] {
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settings = useClientSettings(selectProjectGroupingSettings);
  return buildSidebarProjectSnapshots({
    projects,
    settings,
    groupScratchProjects: true,
    primaryEnvironmentId,
    resolveEnvironmentLabel: () => null,
  });
}

export function ProjectPaneWorkspace({
  workspaceKey,
  active = true,
}: {
  readonly workspaceKey: string;
  readonly active?: boolean;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const resetLabel = gt`Reset workspace`;
  const newWindowLabel = gt`Open workspace in new window`;
  const profileEnvironments = useWorkspaceProfiles();
  const projectGroups = useWorkspaceProjectGroups();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { isMacosDesktop, isWindowFullscreen } = useDesktopFullscreen();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const layout = useWorkspacePaneStore((state) =>
    selectProjectWorkspaceLayout(state, workspaceKey),
  );
  const setPaneCount = useWorkspacePaneStore((state) => state.setPaneCount);
  const setLayoutMode = useWorkspacePaneStore((state) => state.setLayoutMode);
  const resetWorkspace = useWorkspacePaneStore((state) => state.resetWorkspace);
  const swapPanes = useWorkspacePaneStore((state) => state.swapPanes);
  const detachPaneToWorkspace = useWorkspacePaneStore((state) => state.detachPaneToWorkspace);
  const { settleThread } = useThreadActions();
  const settlePaneThread = useStableCallback(settleThread);
  const paneGridRef = useRef<HTMLElement | null>(null);
  const dragPillRef = useRef<HTMLDivElement | null>(null);
  const cleanupActiveDragRef = useRef<(() => void) | null>(null);
  const [activePaneDrag, setActivePaneDrag] = useState<ActiveWorkspacePaneDrag | null>(null);
  const { panes, projectKeys, paneCount, layoutMode, focusedPaneIndex, maximizedPaneIndex } =
    layout;
  const leadPaneRowSpan =
    layoutMode === "grid" && maximizedPaneIndex === null
      ? resolveWorkspaceGridLeadRowSpan(paneCount)
      : 1;
  // DOM order stays sorted by render key; CSS order places each pane in its
  // slot, so a swap restyles panes instead of moving live DOM nodes.
  const renderedPanes = panes
    .slice(0, paneCount)
    .map((paneTarget, index) => ({
      paneTarget,
      index: index as WorkspacePaneIndex,
      key: `${workspacePaneRenderKey(paneTarget, index)}:${panes.slice(0, index).filter((target) => target && paneTarget && "threadId" in target && "threadId" in paneTarget && scopedThreadKey(target) === scopedThreadKey(paneTarget)).length}`,
    }))
    .toSorted((left, right) => left.key.localeCompare(right.key));
  const [paneComposerHandleRefs] = useState(() =>
    Array.from(
      { length: WORKSPACE_PANE_COUNT },
      () => ({ current: null }) as RefObject<ChatComposerHandle | null>,
    ),
  );
  const openWorkspaceWindow = useStableCallback(() => {
    // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Synchronous workspace window open allocates a local view identity.
    const nextWorkspace = window.crypto.randomUUID();
    // Electron routes with hash history, so the workspace id must live in the
    // fragment or the new window falls back to the shared "main" workspace.
    const path = `/workspace?workspace=${encodeURIComponent(nextWorkspace)}`;
    window.open(isElectron ? `/#${path}` : path, "_blank");
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up window drag listeners if the workspace unmounts mid-drag
  useEffect(() => () => cleanupActiveDragRef.current?.(), []);

  const handlePaneHeaderPointerDown = useStableCallback((input: BeginWorkspacePaneDragInput) => {
    const { event, index, rearrangeable, detachable, projectName, title, paneTarget } = input;
    if (event.button !== 0 || (!rearrangeable && !detachable)) return;
    if (isPaneDragTargetIgnored(event.target)) return;

    cleanupActiveDragRef.current?.();

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const headerEl = event.currentTarget;
    let active = false;
    let detachingOutside = false;
    let hoverTargetIndex: WorkspacePaneIndex | null = null;
    let paneRects: WorkspacePaneHitRect[] = [];
    let sourceSize: { readonly width: number; readonly height: number } | undefined;
    let previousUserSelect = "";
    let previousCursor = "";

    const updateDragPillPosition = (clientX: number, clientY: number) => {
      const pill = dragPillRef.current;
      if (pill) {
        pill.style.transform = `translate3d(${Math.round(clientX + 12)}px, ${Math.round(clientY + 12)}px, 0)`;
      }
    };

    const cleanup = (suppressNextClick: boolean) => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onCancel);
      if (cleanupActiveDragRef.current === cancelCleanup) {
        cleanupActiveDragRef.current = null;
      }
      if (active) {
        try {
          if (headerEl.hasPointerCapture(pointerId)) {
            headerEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Pointer capture may already be released if the element detached.
        }
        document.body.style.userSelect = previousUserSelect;
        document.body.style.cursor = previousCursor;
        setActivePaneDrag(null);
      }
      if (suppressNextClick) {
        const suppressClick = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        window.addEventListener("click", suppressClick, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener("click", suppressClick, { capture: true });
        }, 0);
      }
    };

    const cancelCleanup = () => cleanup(false);

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (active && moveEvent.buttons === 0) {
        cleanup(true);
        return;
      }
      if (!active) {
        if (
          Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <
          PANE_DRAG_START_THRESHOLD_PX
        ) {
          return;
        }
        active = true;
        paneRects = Array.from(
          paneGridRef.current?.querySelectorAll<HTMLElement>("[data-workspace-pane]") ?? [],
        ).flatMap((element) => {
          const parsedIndex = Number(element.getAttribute("data-workspace-pane"));
          if (!Number.isInteger(parsedIndex)) return [];
          const rect = element.getBoundingClientRect();
          if (parsedIndex === index && rect.width > 0 && rect.height > 0) {
            sourceSize = { width: Math.round(rect.width), height: Math.round(rect.height) };
          }
          return [
            {
              index: parsedIndex as WorkspacePaneIndex,
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            },
          ];
        });
        try {
          headerEl.setPointerCapture(pointerId);
        } catch {
          // Synthetic test events or detached elements may not support capture.
        }
        window.getSelection()?.removeAllRanges();
        previousUserSelect = document.body.style.userSelect;
        previousCursor = document.body.style.cursor;
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
        setActivePaneDrag({
          sourceIndex: index,
          hoverTargetIndex: null,
          detachingOutside: false,
          projectName,
          title,
          initialClientX: moveEvent.clientX,
          initialClientY: moveEvent.clientY,
        });
      }

      updateDragPillPosition(moveEvent.clientX, moveEvent.clientY);
      const nextOutside =
        detachable &&
        isPointOutsideWorkspaceWindow({
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        });
      const nextHover =
        !nextOutside && rearrangeable
          ? findHoveredWorkspacePaneIndex({
              clientX: moveEvent.clientX,
              clientY: moveEvent.clientY,
              paneRects,
              sourceIndex: index,
            })
          : null;
      if (nextOutside !== detachingOutside || nextHover !== hoverTargetIndex) {
        detachingOutside = nextOutside;
        hoverTargetIndex = nextHover;
        setActivePaneDrag((previous) =>
          previous
            ? {
                ...previous,
                hoverTargetIndex: nextHover,
                detachingOutside: nextOutside,
                initialClientX: moveEvent.clientX,
                initialClientY: moveEvent.clientY,
              }
            : null,
        );
      }
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      if (!active) {
        cleanup(false);
        return;
      }
      const finalOutside =
        detachable &&
        isPointOutsideWorkspaceWindow({
          clientX: upEvent.clientX,
          clientY: upEvent.clientY,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        });
      const finalTarget =
        !finalOutside && rearrangeable
          ? findHoveredWorkspacePaneIndex({
              clientX: upEvent.clientX,
              clientY: upEvent.clientY,
              paneRects,
              sourceIndex: index,
            })
          : null;
      cleanup(true);

      if (finalOutside) {
        // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Synchronous workspace window open allocates a local view identity.
        const nextWorkspace = window.crypto.randomUUID();
        if (paneTarget && "draftId" in paneTarget) {
          handOffDraftToAnotherWindow(paneTarget.draftId);
        }
        detachPaneToWorkspace(workspaceKey, index, nextWorkspace);
        void window.desktopBridge?.flushLocalStorage?.().catch(() => undefined);
        if (window.desktopBridge?.openWorkspaceWindow) {
          void window.desktopBridge
            .openWorkspaceWindow({
              workspaceId: nextWorkspace,
              positionAtCursor: true,
              ...(sourceSize ? { preferredSize: sourceSize } : {}),
            })
            .catch(() => undefined);
        } else {
          const path = `/workspace?workspace=${encodeURIComponent(nextWorkspace)}`;
          const url = isElectron ? `/#${path}` : path;
          const features = isElectron
            ? undefined
            : buildDetachedBrowserWindowFeatures({
                screenX: upEvent.screenX,
                screenY: upEvent.screenY,
                ...(sourceSize ? { preferredSize: sourceSize } : {}),
              });
          window.open(url, "_blank", features);
        }
        return;
      }

      if (finalTarget !== null && finalTarget !== index) {
        swapPanes(workspaceKey, index, finalTarget);
      }
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cleanup(active);
    };

    const onCancel = () => cleanup(active);

    cleanupActiveDragRef.current = cancelCleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onCancel);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes workspace keyboard commands only while its panes are active
  useEffect(() => {
    if (!active) return;

    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isCommandPaletteOpen()) return;
      const currentFocusedPaneIndex = selectProjectWorkspaceLayout(
        useWorkspacePaneStore.getState(),
        workspaceKey,
      ).focusedPaneIndex;
      const focusedComposer = paneComposerHandleRefs[currentFocusedPaneIndex]?.current;
      if (
        !isTerminalFocused() &&
        !isModelPickerOpen() &&
        shouldTypeToFocusComposer(event, { redirectFromUnfocusedWorkspacePane: true }) &&
        focusedComposer?.startTypingAtEnd(event.key)
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.repeat) return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: {
          terminalFocus: isTerminalFocused(),
          modelPickerOpen: isModelPickerOpen(),
        },
      });
      const paneCountMatch = /^workspace\.paneCount\.([1-9])$/.exec(command ?? "");
      const nextPaneCount = paneCountMatch?.[1]
        ? (Number(paneCountMatch[1]) as WorkspacePaneCount)
        : null;
      if (nextPaneCount !== null) {
        event.preventDefault();
        event.stopPropagation();
        setPaneCount(workspaceKey, nextPaneCount);
        return;
      }
      const nextLayoutMode =
        command === "workspace.layout.grid"
          ? "grid"
          : command === "workspace.layout.columns"
            ? "columns"
            : command === "workspace.layout.rows"
              ? "rows"
              : null;
      if (nextLayoutMode !== null) {
        event.preventDefault();
        event.stopPropagation();
        setLayoutMode(workspaceKey, nextLayoutMode);
        return;
      }
      if (command === "workspace.reset") {
        event.preventDefault();
        event.stopPropagation();
        resetWorkspace(workspaceKey);
        return;
      }
      if (command === "workspace.newWindow") {
        event.preventDefault();
        event.stopPropagation();
        openWorkspaceWindow();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onWindowKeyDown, { capture: true });
  }, [
    active,
    keybindings,
    openWorkspaceWindow,
    paneComposerHandleRefs,
    resetWorkspace,
    setLayoutMode,
    setPaneCount,
    workspaceKey,
  ]);

  return (
    <SidebarInset className="flex h-svh min-h-0 flex-col overflow-hidden overscroll-y-none  md:h-dvh">
      {active ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 z-50 flex justify-center",
            isMacosDesktop && !isWindowFullscreen
              ? "top-[calc(var(--workspace-topbar-height)+0.75rem)]"
              : "top-3",
          )}
        >
          <WorkspaceUpdatePill />
        </div>
      ) : null}
      {!isWindowFullscreen ? (
        <header className="drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-b border-border bg-background pr-3 pl-(--workspace-titlebar-content-left)">
          <div className="min-w-0 flex-1" aria-hidden />
          <div
            className="flex items-center gap-1 [-webkit-app-region:no-drag]"
            aria-label={gt`Workspace layout controls`}
          >
            <div className="relative h-6 w-[4.75rem] shrink-0 text-2xs">
              <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-muted-foreground">
                <T>Panes</T>
              </span>
              <select
                aria-label={gt`Number of panes`}
                className="h-6 w-full appearance-none rounded-md border border-border bg-background pr-5 pl-10.5 text-2xs text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                value={String(paneCount)}
                onChange={(event) =>
                  setPaneCount(
                    workspaceKey,
                    Number(event.currentTarget.value) as WorkspacePaneCount,
                  )
                }
              >
                {WORKSPACE_PANE_COUNTS.map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
              <ChevronDownIcon
                className="pointer-events-none absolute top-1/2 right-1.5 size-3 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
            </div>
            {WORKSPACE_LAYOUT_OPTIONS.map(([mode, Icon, message]) => {
              const label = resolveMessage(message);
              return (
                <Button
                  key={mode}
                  size="icon-micro"
                  variant={layoutMode === mode ? "secondary" : "ghost"}
                  aria-label={label}
                  title={label}
                  onClick={() => setLayoutMode(workspaceKey, mode)}
                >
                  <Icon className="size-3" />
                </Button>
              );
            })}
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={resetLabel}
              title={resetLabel}
              onClick={() => resetWorkspace(workspaceKey)}
            >
              <RotateCcwIcon className="size-3" />
            </Button>
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={newWindowLabel}
              title={newWindowLabel}
              onClick={openWorkspaceWindow}
            >
              <SquareArrowOutUpRightIcon className="size-3" />
            </Button>
          </div>
        </header>
      ) : null}
      <main
        ref={paneGridRef}
        className={cn(
          "grid min-h-0 min-w-0 flex-1 bg-border",
          maximizedPaneIndex !== null ? "grid-cols-1 grid-rows-1" : "gap-px",
        )}
        style={
          maximizedPaneIndex !== null
            ? undefined
            : layoutMode === "columns"
              ? { gridTemplateColumns: `repeat(${paneCount}, minmax(0, 1fr))` }
              : layoutMode === "rows"
                ? { gridTemplateRows: `repeat(${paneCount}, minmax(0, 1fr))` }
                : {
                    gridTemplateColumns: `repeat(${resolveWorkspaceGridColumnCount(paneCount)}, minmax(0, 1fr))`,
                    gridAutoRows: "minmax(0, 1fr)",
                  }
        }
      >
        {renderedPanes.map(({ paneTarget, index, key }) => {
          if (maximizedPaneIndex !== null && maximizedPaneIndex !== index) return null;
          const paneRearrangeable = maximizedPaneIndex === null && paneCount > 1;
          const paneDetachable = paneCount > 1 || paneTarget !== null;
          return (
            <WorkspacePane
              key={key}
              workspaceKey={workspaceKey}
              index={index}
              paneTarget={paneTarget}
              projectKey={resolveSidebarProjectScopeKey({
                groups: projectGroups,
                key: projectKeys[index] ?? null,
                settings: projectGroupingSettings,
              })}
              projects={projectGroups}
              profileEnvironments={profileEnvironments}
              focused={active && focusedPaneIndex === index}
              maximized={maximizedPaneIndex === index}
              rearrangeable={paneRearrangeable}
              detachable={paneDetachable}
              draggingPane={activePaneDrag?.sourceIndex === index}
              detachingPane={
                activePaneDrag?.sourceIndex === index && activePaneDrag.detachingOutside
              }
              paneDropActive={activePaneDrag?.hoverTargetIndex === index}
              leadPaneRowSpan={index === 0 ? leadPaneRowSpan : 1}
              composerHandleRef={paneComposerHandleRefs[index]!}
              settleThread={settlePaneThread}
              onHeaderPointerDown={handlePaneHeaderPointerDown}
            />
          );
        })}
      </main>
      {activePaneDrag && !activePaneDrag.detachingOutside ? (
        <div
          ref={dragPillRef}
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 z-[100] flex max-w-72 items-center gap-1.5 rounded-md border border-primary/40 bg-background/95 px-2.5 py-1.5 text-2xs font-medium text-foreground shadow-lg backdrop-blur-sm"
          style={{
            transform: `translate3d(${Math.round(activePaneDrag.initialClientX + 12)}px, ${Math.round(activePaneDrag.initialClientY + 12)}px, 0)`,
          }}
        >
          <GripVerticalIcon className="size-3 shrink-0 text-muted-foreground" />
          {activePaneDrag.projectName ? (
            <>
              <span className="max-w-28 shrink-0 truncate">{activePaneDrag.projectName}</span>
              <span className="shrink-0 text-border">/</span>
            </>
          ) : null}
          <span className="min-w-0 truncate text-muted-foreground">{activePaneDrag.title}</span>
        </div>
      ) : null}
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/workspace")({
  validateSearch: (search: Record<string, unknown>) => ({
    workspace: typeof search.workspace === "string" ? search.workspace : undefined,
  }),
  component: () => null,
});
