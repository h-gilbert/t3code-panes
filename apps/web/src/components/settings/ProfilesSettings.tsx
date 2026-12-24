import { useAtomValue } from "@effect/atom-react";
import { useSearch } from "@tanstack/react-router";
import { AuthAccessReadScope, AuthAccessWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import type {
  ProfileBrowserMode,
  ProfileNetworkMode,
  ProfileProjectAssignment,
  ProfileRuntimeStatus,
  ProfileSummary,
  ProfileUpdatePatch,
} from "@t3tools/contracts/profiles";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ThreadEnvMode } from "@t3tools/contracts/environment";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CopyIcon,
  FolderPlusIcon,
  GlobeIcon,
  KeyRoundIcon,
  LinkIcon,
  PlayIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  SquareIcon,
  Trash2Icon,
  UnplugIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { usePreviewWebviewConfig } from "~/browser/previewWebviewConfigState";
import { requestConfirmDialog } from "~/confirmDialog";
import { environmentCatalog } from "~/connection/catalog";
import { connectPairing } from "~/connection/onboarding";
import { isElectron } from "~/env";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { profilesEnvironment } from "~/state/profiles";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useAccessEnvironment } from "./useAccessEnvironment";

const CONFIGURABLE_DRIVERS: ReadonlyArray<{
  readonly driver: ProviderDriverKind;
  readonly label: string;
}> = [
  { driver: ProviderDriverKind.make("claudeAgent"), label: "Claude Code" },
  { driver: ProviderDriverKind.make("codex"), label: "Codex" },
  { driver: ProviderDriverKind.make("antigravity"), label: "Antigravity" },
  { driver: ProviderDriverKind.make("cursor"), label: "Cursor" },
  { driver: ProviderDriverKind.make("opencode"), label: "OpenCode" },
];

const RUNTIME_MODE_OPTIONS = [
  { value: "unrestricted" as const, label: msg("Unrestricted (up to Full access)") },
  { value: "full-access" as const, label: msg("Full access") },
  { value: "auto" as const, label: msg("Auto") },
  { value: "auto-accept-edits" as const, label: msg("Auto-accept edits") },
  { value: "approval-required" as const, label: msg("Supervised (approval required)") },
] as const;

function statusBadgeVariant(
  status: ProfileRuntimeStatus,
): "success" | "warning" | "error" | "secondary" {
  switch (status) {
    case "running":
      return "success";
    case "starting":
      return "warning";
    case "error":
      return "error";
    case "stopped":
      return "secondary";
  }
}

function errorMessageFromResult(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { readonly message?: unknown }).message === "string"
  ) {
    const message = (error as { readonly message: string }).message.trim();
    if (message.length > 0) return message;
  }
  return fallback;
}

export function ProfilesSettings() {
  const gt = useGT();
  const linkedEnvironmentId = useSearch({
    strict: false,
    select: (search) =>
      typeof search.machine === "string" ? EnvironmentId.make(search.machine) : null,
  });
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState(linkedEnvironmentId);
  const { candidates: allCandidates, environment: resolvedEnvironment } =
    useAccessEnvironment(selectedEnvironmentId);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const candidates = allCandidates.filter(
    (candidate) =>
      candidate.environmentId === primaryEnvironmentId ||
      candidate.environmentId === selectedEnvironmentId ||
      candidate.serverConfig?.managedPolicy?.limits?.profiles !== false,
  );
  const targetEnvironmentId = (candidates.find(
    (candidate) => candidate.environmentId === selectedEnvironmentId,
  )?.environmentId ??
    candidates.find((candidate) => candidate.environmentId === resolvedEnvironment?.environmentId)
      ?.environmentId ??
    candidates[0]?.environmentId ??
    primaryEnvironmentId) as EnvironmentId | null;

  const environmentPicker =
    candidates.length > 1 && targetEnvironmentId !== null ? (
      <div className="flex min-w-0 items-center gap-1.5 px-3 text-sm text-muted-foreground sm:px-4">
        <span className="shrink-0">
          <T>Showing profiles for</T>
        </span>
        <Select
          value={targetEnvironmentId}
          onValueChange={(next) => {
            if (next !== null) setSelectedEnvironmentId(next);
          }}
        >
          <SelectTrigger size="sm" className="w-auto max-w-72" aria-label={gt`Environment`}>
            <SelectValue>
              {(value: EnvironmentId) => {
                const environment = candidates.find(
                  (candidate) => candidate.environmentId === value,
                );
                return environment ? settingsScopeEnvironmentLabel(environment, candidates) : null;
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {candidates.map((environment) => (
              <SelectItem
                hideIndicator
                key={environment.environmentId}
                value={environment.environmentId}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <EnvironmentMachineIcon
                    aria-hidden
                    kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                    className="size-3.5 shrink-0"
                  />
                  <span className="min-w-0 truncate">
                    {settingsScopeEnvironmentLabel(environment, candidates)}
                  </span>
                  {environment.connection.phase !== "connected" ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <T>Offline</T>
                    </span>
                  ) : null}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    ) : null;

  // Keyed so dialogs, selection, and feedback never carry over across machines.
  return (
    <ProfilesSettingsContent
      key={targetEnvironmentId ?? "none"}
      targetEnvironmentId={targetEnvironmentId}
      environmentPicker={environmentPicker}
    />
  );
}

function ProfilesSettingsContent({
  targetEnvironmentId,
  environmentPicker,
}: {
  readonly targetEnvironmentId: EnvironmentId | null;
  readonly environmentPicker: ReactNode;
}) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const connectedWorkspaceEnvironmentIds = new Set(
    environments
      .filter((entry) => entry.environmentId !== primaryEnvironmentId)
      .map((entry) => entry.environmentId),
  );

  const managedPolicy = targetEnvironmentId
    ? serverConfigs.get(targetEnvironmentId)?.managedPolicy
    : undefined;
  const profilesDisabledByPolicy = managedPolicy?.limits?.profiles === false;

  const canRead = useEnvironmentScope(targetEnvironmentId, AuthAccessReadScope);
  const canWrite = useEnvironmentScope(targetEnvironmentId, AuthAccessWriteScope);

  const query = useEnvironmentQuery(
    targetEnvironmentId !== null && canRead && !profilesDisabledByPolicy
      ? profilesEnvironment.list({ environmentId: targetEnvironmentId, input: {} })
      : null,
  );

  const createProfile = useAtomCommand(profilesEnvironment.create, {
    label: "create profile",
    reportFailure: false,
    reportDefect: false,
  });
  const adoptProfile = useAtomCommand(profilesEnvironment.adopt, {
    label: "adopt profile",
    reportFailure: false,
    reportDefect: false,
  });
  const updateProfile = useAtomCommand(profilesEnvironment.update, {
    label: "update profile",
    reportFailure: false,
    reportDefect: false,
  });
  const deleteProfile = useAtomCommand(profilesEnvironment.delete, {
    label: "delete profile",
    reportFailure: false,
    reportDefect: false,
  });
  const startProfile = useAtomCommand(profilesEnvironment.start, {
    label: "start profile",
    reportFailure: false,
    reportDefect: false,
  });
  const stopProfile = useAtomCommand(profilesEnvironment.stop, {
    label: "stop profile",
    reportFailure: false,
    reportDefect: false,
  });
  const restartProfile = useAtomCommand(profilesEnvironment.restart, {
    label: "restart profile",
    reportFailure: false,
    reportDefect: false,
  });
  const setPassword = useAtomCommand(profilesEnvironment.setPassword, {
    label: "set profile password",
    reportFailure: false,
    reportDefect: false,
  });
  const createPairingLink = useAtomCommand(profilesEnvironment.createPairingLink, {
    label: "create profile pairing link",
    reportFailure: false,
    reportDefect: false,
  });
  const connectPairingEnvironment = useAtomCommand(connectPairing, {
    label: "connect profile in workspace",
    reportFailure: false,
    reportDefect: false,
  });
  const removeEnvironment = useAtomCommand(environmentCatalog.remove, {
    label: "disconnect profile from workspace",
    reportFailure: false,
    reportDefect: false,
  });

  const canCreate = useAtomValue(profilesEnvironment.create.permissionAtom(targetEnvironmentId));

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [adoptDialogOpen, setAdoptDialogOpen] = useState(false);
  const [browserInspectorProfile, setBrowserInspectorProfile] = useState<ProfileSummary | null>(
    null,
  );
  const [busyProfileId, setBusyProfileId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly variant: "error" | "success" | "info";
    readonly text: string;
  } | null>(null);

  if (targetEnvironmentId === null) {
    return (
      <SettingsPageContainer>
        {environmentPicker}
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to manage collaborator profiles.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  if (profilesDisabledByPolicy) {
    return (
      <SettingsPageContainer>
        {environmentPicker}
        <Alert>
          <AlertDescription>
            <T>Profile management is disabled inside a managed profile environment.</T>
          </AlertDescription>
        </Alert>
      </SettingsPageContainer>
    );
  }

  if (!canRead) {
    return (
      <SettingsPageContainer>
        {environmentPicker}
        <Alert>
          <AlertDescription>
            <T>Your current session does not have permission to view profiles on this host.</T>
          </AlertDescription>
        </Alert>
      </SettingsPageContainer>
    );
  }

  const profiles = query.data?.profiles ?? [];
  const selectedProfile =
    profiles.find((entry) => entry.config.id === selectedProfileId) ?? profiles[0] ?? null;

  const runLifecycle = async (profile: ProfileSummary, action: "start" | "stop" | "restart") => {
    setBusyProfileId(profile.config.id);
    setFeedback(null);
    const command =
      action === "start" ? startProfile : action === "stop" ? stopProfile : restartProfile;
    const result = await command({
      environmentId: targetEnvironmentId,
      input: { id: profile.config.id },
    });
    setBusyProfileId(null);
    if (result._tag === "Success") {
      query.refresh();
      setFeedback({
        variant: "success",
        text:
          action === "start"
            ? gt`Started ${profile.config.label}.`
            : action === "stop"
              ? gt`Stopped ${profile.config.label}.`
              : gt`Restarted ${profile.config.label}.`,
      });
    } else {
      setFeedback({
        variant: "error",
        text: errorMessageFromResult(result.cause, gt`Failed to ${action} profile.`),
      });
    }
  };

  const handleDelete = async (profile: ProfileSummary) => {
    const confirmed = await requestConfirmDialog(
      profile.config.adopted
        ? gt`Remove ${profile.config.label} from managed profiles? Its existing directory (${profile.config.baseDir}) will be kept on disk.`
        : gt`Remove ${profile.config.label} from managed profiles? Its server will be stopped.`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setBusyProfileId(profile.config.id);
    setFeedback(null);
    const result = await deleteProfile({
      environmentId: targetEnvironmentId,
      input: { id: profile.config.id, removeData: false },
    });
    setBusyProfileId(null);
    if (result._tag === "Success") {
      if (selectedProfileId === profile.config.id) setSelectedProfileId(null);
      query.refresh();
      setFeedback({ variant: "info", text: gt`Removed profile ${profile.config.label}.` });
    } else {
      setFeedback({
        variant: "error",
        text: errorMessageFromResult(result.cause, gt`Failed to delete profile.`),
      });
    }
  };

  const handleCopyText = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value).catch(() => {});
    setFeedback({ variant: "info", text: gt`Copied ${label} to clipboard.` });
  };

  const handleConnectInWorkspace = async (profile: ProfileSummary) => {
    setBusyProfileId(profile.config.id);
    setFeedback(null);
    const linkResult = await createPairingLink({
      environmentId: targetEnvironmentId,
      input: { id: profile.config.id },
    });
    if (linkResult._tag !== "Success") {
      setBusyProfileId(null);
      setFeedback({
        variant: "error",
        text: errorMessageFromResult(
          linkResult.cause,
          gt`Failed to mint a pairing credential for ${profile.config.label}.`,
        ),
      });
      return;
    }
    const hostname = window.location.hostname;
    const canUseLoopback =
      targetEnvironmentId === primaryEnvironmentId &&
      (isElectron || hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1");
    const connectResult = await connectPairingEnvironment(
      canUseLoopback
        ? {
            host: profile.loopbackUrl,
            pairingCode: linkResult.value.token,
            ...(profile.environmentId ? { expectedEnvironmentId: profile.environmentId } : {}),
          }
        : {
            pairingUrl: linkResult.value.pairingUrl,
            ...(profile.environmentId ? { expectedEnvironmentId: profile.environmentId } : {}),
          },
    );
    setBusyProfileId(null);
    if (connectResult._tag === "Success") {
      query.refresh();
      setFeedback({
        variant: "success",
        text: gt`Connected ${profile.config.label} in your workspace. Its threads now appear under Profiles in empty panes.`,
      });
    } else {
      setFeedback({
        variant: "error",
        text: errorMessageFromResult(
          connectResult.cause,
          gt`Failed to connect ${profile.config.label} in your workspace.`,
        ),
      });
    }
  };

  const handleDisconnectFromWorkspace = async (profile: ProfileSummary) => {
    if (profile.environmentId === null) return;
    setBusyProfileId(profile.config.id);
    setFeedback(null);
    const result = await removeEnvironment(profile.environmentId);
    setBusyProfileId(null);
    if (result._tag === "Success") {
      setFeedback({
        variant: "info",
        text: gt`Disconnected ${profile.config.label} from your workspace.`,
      });
    } else {
      setFeedback({
        variant: "error",
        text: errorMessageFromResult(
          result.cause,
          gt`Failed to disconnect ${profile.config.label} from your workspace.`,
        ),
      });
    }
  };

  return (
    <SettingsPageContainer>
      {environmentPicker}
      <div className="space-y-6">
        <SettingsSection
          id="profiles"
          title={gt`Collaborator profiles`}
          headerAction={
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => query.refresh()}>
                <RefreshCwIcon className="size-3.5" />
                <T>Refresh</T>
              </Button>
              {canWrite && canCreate ? (
                <>
                  <Button size="xs" variant="outline" onClick={() => setAdoptDialogOpen(true)}>
                    <FolderPlusIcon className="size-3.5" />
                    <T>Adopt directory</T>
                  </Button>
                  <Button size="xs" onClick={() => setCreateDialogOpen(true)}>
                    <PlusIcon className="size-3.5" />
                    <T>New profile</T>
                  </Button>
                </>
              ) : null}
            </div>
          }
        >
          {feedback ? (
            <div className="px-4 pt-3">
              <Alert variant={feedback.variant === "error" ? "error" : "info"}>
                <AlertDescription>{feedback.text}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          {profiles.length === 0 ? (
            <div className="flex flex-col items-start gap-2 px-4 py-6 text-sm text-muted-foreground">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <UsersIcon className="size-4" />
                <T>No profiles configured yet</T>
              </div>
              <p>
                <T>
                  Create a new profile or adopt an existing isolated T3 directory (such as
                  ~/.t3-traind-emile) to manage its lifecycle, login, repositories, and isolated
                  shared browser from here.
                </T>
              </p>
            </div>
          ) : (
            <div className="divide-y">
              {profiles.map((profile) => {
                const isSelected = selectedProfile?.config.id === profile.config.id;
                const isBusy = busyProfileId === profile.config.id;
                const isConnectedInWorkspace =
                  profile.environmentId !== null &&
                  connectedWorkspaceEnvironmentIds.has(profile.environmentId);
                return (
                  <div
                    key={profile.config.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                      isSelected ? "bg-accent/35" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left"
                      onClick={() => setSelectedProfileId(profile.config.id)}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {profile.config.label}
                        </span>
                        <Badge variant={statusBadgeVariant(profile.status)} size="sm">
                          {profile.status}
                        </Badge>
                        {isConnectedInWorkspace ? (
                          <Badge variant="success" size="sm">
                            <T>In workspace</T>
                          </Badge>
                        ) : null}
                        {profile.connectLinked ? (
                          <Badge variant="info" size="sm">
                            T3 Connect
                          </Badge>
                        ) : null}
                        {profile.passwordUsername ? (
                          <Badge variant="outline" size="sm">
                            {gt`Login: ${profile.passwordUsername}`}
                          </Badge>
                        ) : null}
                        {profile.githubAccount ? (
                          <Badge variant="outline" size="sm">
                            @{profile.githubAccount}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{profile.loopbackUrl}</span>
                        {profile.serverVersion ? <span>v{profile.serverVersion}</span> : null}
                        <span>
                          {profile.config.projects.length}{" "}
                          {profile.config.projects.length === 1 ? gt`project` : gt`projects`}
                        </span>
                        <span>
                          {profile.config.browserMode === "desktop-isolated"
                            ? gt`Shared desktop browser (isolated)`
                            : gt`Headless browser`}
                        </span>
                      </div>
                      {profile.lastError ? (
                        <p className="text-xs text-destructive">{profile.lastError}</p>
                      ) : null}
                    </button>

                    {canWrite ? (
                      <div className="flex shrink-0 flex-wrap items-center gap-1">
                        {isConnectedInWorkspace ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void handleDisconnectFromWorkspace(profile)}
                          >
                            <UnplugIcon className="size-3.5" />
                            <T>Disconnect</T>
                          </Button>
                        ) : profile.status === "running" ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void handleConnectInWorkspace(profile)}
                          >
                            <PlugIcon className="size-3.5" />
                            <T>Connect in workspace</T>
                          </Button>
                        ) : null}
                        {profile.status === "running" || profile.status === "starting" ? (
                          <>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void runLifecycle(profile, "restart")}
                            >
                              <RotateCwIcon className="size-3.5" />
                              <T>Restart</T>
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void runLifecycle(profile, "stop")}
                            >
                              <SquareIcon className="size-3.5" />
                              <T>Stop</T>
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void runLifecycle(profile, "start")}
                          >
                            <PlayIcon className="size-3.5" />
                            <T>Start</T>
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => void handleDelete(profile)}
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSection>

        {selectedProfile ? (
          <ProfileDetailEditor
            key={`${selectedProfile.config.id}:${selectedProfile.config.updatedAt}`}
            hostEnvironmentId={targetEnvironmentId}
            profile={selectedProfile}
            canWrite={canWrite}
            onCopyText={handleCopyText}
            onOpenBrowserInspector={() => setBrowserInspectorProfile(selectedProfile)}
            onSave={async (patch) => {
              setFeedback(null);
              const result = await updateProfile({
                environmentId: targetEnvironmentId,
                input: { id: selectedProfile.config.id, patch },
              });
              if (result._tag === "Success") {
                query.refresh();
                setFeedback({
                  variant: "success",
                  text: gt`Saved settings for ${selectedProfile.config.label}.`,
                });
                return true;
              }
              setFeedback({
                variant: "error",
                text: errorMessageFromResult(result.cause, gt`Failed to update profile.`),
              });
              return false;
            }}
            onSetPassword={async (input) => {
              setFeedback(null);
              const result = await setPassword({
                environmentId: targetEnvironmentId,
                input,
              });
              if (result._tag === "Success") {
                query.refresh();
                setFeedback({
                  variant: "success",
                  text:
                    "clear" in input
                      ? gt`Cleared direct password login for ${selectedProfile.config.label}.`
                      : gt`Updated direct login credentials for ${selectedProfile.config.label}.`,
                });
                return true;
              }
              setFeedback({
                variant: "error",
                text: errorMessageFromResult(result.cause, gt`Failed to update password login.`),
              });
              return false;
            }}
            onCreatePairingLink={async () => {
              setFeedback(null);
              const result = await createPairingLink({
                environmentId: targetEnvironmentId,
                input: { id: selectedProfile.config.id },
              });
              if (result._tag === "Success") {
                await navigator.clipboard.writeText(result.value.pairingUrl).catch(() => {});
                setFeedback({
                  variant: "success",
                  text: gt`Created and copied one-time pairing link: ${result.value.pairingUrl}`,
                });
              } else {
                setFeedback({
                  variant: "error",
                  text: errorMessageFromResult(result.cause, gt`Failed to create pairing link.`),
                });
              }
            }}
          />
        ) : null}
      </div>

      <CreateProfileDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onSubmit={async (payload) => {
          setFeedback(null);
          const result = await createProfile({
            environmentId: targetEnvironmentId,
            input: payload,
          });
          if (result._tag === "Success") {
            setSelectedProfileId(result.value.config.id);
            query.refresh();
            setCreateDialogOpen(false);
            setFeedback({
              variant: "success",
              text: gt`Created profile ${result.value.config.label}.`,
            });
            return null;
          }
          return errorMessageFromResult(result.cause, gt`Failed to create profile.`);
        }}
      />

      <AdoptProfileDialog
        open={adoptDialogOpen}
        onOpenChange={setAdoptDialogOpen}
        onSubmit={async (payload) => {
          setFeedback(null);
          const result = await adoptProfile({
            environmentId: targetEnvironmentId,
            input: payload,
          });
          if (result._tag === "Success") {
            setSelectedProfileId(result.value.config.id);
            query.refresh();
            setAdoptDialogOpen(false);
            setFeedback({
              variant: "success",
              text: gt`Adopted profile ${result.value.config.label} from ${result.value.config.baseDir}.`,
            });
            return null;
          }
          return errorMessageFromResult(result.cause, gt`Failed to adopt profile directory.`);
        }}
      />

      {browserInspectorProfile && browserInspectorProfile.environmentId ? (
        <ProfileBrowserInspectorDialog
          profile={browserInspectorProfile}
          profileEnvironmentId={browserInspectorProfile.environmentId}
          onClose={() => setBrowserInspectorProfile(null)}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

function ProfileDetailEditor({
  hostEnvironmentId,
  profile,
  canWrite,
  onCopyText,
  onOpenBrowserInspector,
  onSave,
  onSetPassword,
  onCreatePairingLink,
}: {
  readonly hostEnvironmentId: EnvironmentId;
  readonly profile: ProfileSummary;
  readonly canWrite: boolean;
  readonly onCopyText: (value: string, label: string) => Promise<void>;
  readonly onOpenBrowserInspector: () => void;
  readonly onSave: (patch: ProfileUpdatePatch) => Promise<boolean>;
  readonly onSetPassword: (
    input:
      | {
          readonly id: ProfileSummary["config"]["id"];
          readonly username: string;
          readonly password: string;
        }
      | { readonly id: ProfileSummary["config"]["id"]; readonly clear: true },
  ) => Promise<boolean>;
  readonly onCreatePairingLink: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const allProjects = useProjects();
  const hostProjects = allProjects.filter((project) => project.environmentId === hostEnvironmentId);

  const [label, setLabel] = useState(profile.config.label);
  const [port, setPort] = useState(String(profile.config.port));
  const [autoStart, setAutoStart] = useState(profile.config.autoStart);
  const [networkMode, setNetworkMode] = useState<ProfileNetworkMode>(profile.config.networkMode);
  const [browserMode, setBrowserMode] = useState<ProfileBrowserMode>(profile.config.browserMode);
  const [projectsLocked, setProjectsLocked] = useState(profile.config.projectsLocked);
  const [projects, setProjects] = useState<ReadonlyArray<ProfileProjectAssignment>>(
    profile.config.projects,
  );
  const [customProjectTitle, setCustomProjectTitle] = useState("");
  const [customProjectRoot, setCustomProjectRoot] = useState("");
  const [allowedDrivers, setAllowedDrivers] = useState<ReadonlyArray<ProviderDriverKind>>(
    profile.config.allowedDrivers,
  );
  const [maxRuntimeMode, setMaxRuntimeMode] = useState<"unrestricted" | RuntimeMode>(
    profile.config.maxRuntimeMode ?? "unrestricted",
  );
  const [defaultThreadEnvMode, setDefaultThreadEnvMode] = useState<ThreadEnvMode>(
    profile.config.defaultThreadEnvMode,
  );
  const [gitAuthorName, setGitAuthorName] = useState(profile.config.gitIdentity?.authorName ?? "");
  const [gitAuthorEmail, setGitAuthorEmail] = useState(
    profile.config.gitIdentity?.authorEmail ?? "",
  );
  const [ghConfigDir, setGhConfigDir] = useState(profile.config.gitIdentity?.ghConfigDir ?? "");
  const [instructions, setInstructions] = useState(profile.config.instructions);

  const [loginUsername, setLoginUsername] = useState(
    profile.passwordUsername ?? profile.config.slug,
  );
  const [loginPassword, setLoginPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const toggleHostProject = (hostProject: (typeof hostProjects)[number], checked: boolean) => {
    const folders = hostProject.trackedFolders ?? [];
    if (checked) {
      if (projects.some((entry) => entry.workspaceRoot === hostProject.workspaceRoot)) return;
      setProjects([
        ...projects,
        {
          title: hostProject.title,
          workspaceRoot: hostProject.workspaceRoot,
          ...(folders.length > 0
            ? { trackedFolderPaths: folders.map((folder) => folder.path) }
            : {}),
        },
      ]);
      return;
    }
    setProjects(projects.filter((entry) => entry.workspaceRoot !== hostProject.workspaceRoot));
  };

  const toggleSubFolder = (
    workspaceRoot: string,
    folderPath: string,
    allFolderPaths: ReadonlyArray<string>,
    checked: boolean,
  ) => {
    setProjects(
      projects.map((entry) => {
        if (entry.workspaceRoot !== workspaceRoot) return entry;
        const current = new Set(entry.trackedFolderPaths ?? allFolderPaths);
        if (checked) current.add(folderPath);
        else current.delete(folderPath);
        return { ...entry, trackedFolderPaths: [...current] };
      }),
    );
  };

  const addCustomProject = () => {
    const trimmedRoot = customProjectRoot.trim();
    if (!trimmedRoot) return;
    const trimmedTitle =
      customProjectTitle.trim() || trimmedRoot.split(/[\\/]/).filter(Boolean).at(-1) || "Project";
    if (!projects.some((entry) => entry.workspaceRoot === trimmedRoot)) {
      setProjects([...projects, { title: trimmedTitle, workspaceRoot: trimmedRoot }]);
    }
    setCustomProjectTitle("");
    setCustomProjectRoot("");
  };

  const toggleDriver = (driver: ProviderDriverKind, checked: boolean) => {
    if (allowedDrivers.length === 0) {
      // Transitioning from "all allowed" to an explicit allowlist.
      if (!checked) {
        setAllowedDrivers(
          CONFIGURABLE_DRIVERS.map((entry) => entry.driver).filter((entry) => entry !== driver),
        );
      }
      return;
    }
    const next = checked
      ? [...new Set([...allowedDrivers, driver])]
      : allowedDrivers.filter((entry) => entry !== driver);
    setAllowedDrivers(next);
  };

  const handleSave = async () => {
    const parsedPort = Number.parseInt(port, 10);
    setSaving(true);
    await onSave({
      label: label.trim() || profile.config.label,
      ...(Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
        ? { port: parsedPort }
        : {}),
      autoStart,
      networkMode,
      browserMode,
      projectsLocked,
      projects,
      allowedDrivers,
      maxRuntimeMode: maxRuntimeMode === "unrestricted" ? null : maxRuntimeMode,
      defaultThreadEnvMode,
      gitIdentity:
        gitAuthorName.trim() && gitAuthorEmail.trim()
          ? {
              authorName: gitAuthorName.trim(),
              authorEmail: gitAuthorEmail.trim(),
              ...(ghConfigDir.trim() ? { ghConfigDir: ghConfigDir.trim() } : {}),
            }
          : null,
      instructions,
    });
    setSaving(false);
  };

  const handleSavePassword = async () => {
    if (!loginUsername.trim() || !loginPassword) return;
    setSavingPassword(true);
    const ok = await onSetPassword({
      id: profile.config.id,
      username: loginUsername.trim(),
      password: loginPassword,
    });
    if (ok) setLoginPassword("");
    setSavingPassword(false);
  };

  const handleClearPassword = async () => {
    setSavingPassword(true);
    await onSetPassword({ id: profile.config.id, clear: true });
    setSavingPassword(false);
  };

  return (
    <div className="space-y-6">
      <SettingsSection
        id="profile-general"
        title={gt`Profile settings: ${profile.config.label}`}
        headerAction={
          canWrite ? (
            <Button size="xs" disabled={saving} onClick={() => void handleSave()}>
              {saving ? gt`Saving...` : gt`Save & apply`}
            </Button>
          ) : null
        }
      >
        <SettingsRow title={gt`Display name`} description={gt`Environment label shown in T3 Code.`}>
          <div className="w-60">
            <Input
              nativeInput
              disabled={!canWrite}
              value={label}
              onChange={(event) => setLabel(event.currentTarget.value)}
            />
          </div>
        </SettingsRow>

        <SettingsRow
          title={gt`Port & auto-start`}
          description={gt`Starts automatically with this host and restarts on updates.`}
        >
          <div className="flex items-center gap-3">
            <div className="w-24">
              <Input
                nativeInput
                disabled={!canWrite}
                value={port}
                onChange={(event) => setPort(event.currentTarget.value)}
              />
            </div>
            <Switch checked={autoStart} disabled={!canWrite} onCheckedChange={setAutoStart} />
          </div>
        </SettingsRow>

        <SettingsRow
          title={gt`Expose on Tailscale / LAN`}
          description={gt`Off binds loopback only (use T3 Connect). On also binds 0.0.0.0 so direct login works over Tailscale or LAN.`}
        >
          <Switch
            checked={networkMode === "tailscale-lan"}
            disabled={!canWrite}
            onCheckedChange={(checked) => setNetworkMode(checked ? "tailscale-lan" : "loopback")}
          />
        </SettingsRow>

        <SettingsRow
          title={gt`Direct URLs`}
          description={
            profile.connectHostname
              ? gt`T3 Connect hostname: https://${profile.connectHostname}`
              : gt`Link T3 Connect from this profile's Settings → Connections for remote & mobile push access.`
          }
        >
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => void onCopyText(profile.loopbackUrl, profile.loopbackUrl)}
            >
              <CopyIcon className="size-3" />
              {profile.loopbackUrl}
            </Button>
            {profile.networkUrls.map((url) => (
              <Button
                key={url}
                size="xs"
                variant="outline"
                onClick={() => void onCopyText(url, url)}
              >
                <CopyIcon className="size-3" />
                {url}
              </Button>
            ))}
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection id="profile-access" title={gt`Login & access`}>
        <SettingsRow
          title={gt`Direct username & password`}
          description={
            profile.passwordUsername
              ? gt`Active login username: ${profile.passwordUsername}`
              : gt`No direct password set yet. Set one so this user can sign in on the profile URL.`
          }
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="w-36">
              <Input
                nativeInput
                disabled={!canWrite || savingPassword}
                placeholder={gt`Username`}
                value={loginUsername}
                onChange={(event) => setLoginUsername(event.currentTarget.value)}
              />
            </div>
            <div className="w-40">
              <Input
                nativeInput
                disabled={!canWrite || savingPassword}
                placeholder={gt`New password`}
                type="password"
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.currentTarget.value)}
              />
            </div>
            <Button
              size="xs"
              disabled={
                !canWrite || savingPassword || !loginUsername.trim() || loginPassword.length < 4
              }
              onClick={() => void handleSavePassword()}
            >
              <KeyRoundIcon className="size-3.5" />
              <T>Set login</T>
            </Button>
            {profile.passwordUsername ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!canWrite || savingPassword}
                onClick={() => void handleClearPassword()}
              >
                <T>Clear</T>
              </Button>
            ) : null}
          </div>
        </SettingsRow>

        <SettingsRow
          title={gt`One-time pairing link`}
          description={gt`Mint a single-use pairing URL for web or desktop sign-in without sharing a password.`}
        >
          <Button
            size="xs"
            variant="outline"
            disabled={!canWrite}
            onClick={() => void onCreatePairingLink()}
          >
            <LinkIcon className="size-3.5" />
            <T>Create & copy link</T>
          </Button>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection id="profile-browser" title={gt`Shared browser on this host`}>
        <SettingsRow
          title={gt`Use isolated Desktop shared browser`}
          description={gt`Streams live to the profile user's devices while keeping cookies, storage, and saved logins strictly separated from yours.`}
        >
          <Switch
            checked={browserMode === "desktop-isolated"}
            disabled={!canWrite}
            onCheckedChange={(checked) => setBrowserMode(checked ? "desktop-isolated" : "headless")}
          />
        </SettingsRow>

        {isElectron && browserMode === "desktop-isolated" && profile.environmentId !== null ? (
          <SettingsRow
            title={gt`Open profile browser`}
            description={gt`Opens a window directly inside this profile's isolated Electron partition so you can help them sign into a site.`}
          >
            <Button size="xs" variant="outline" onClick={onOpenBrowserInspector}>
              <GlobeIcon className="size-3.5" />
              <T>Open profile browser</T>
            </Button>
          </SettingsRow>
        ) : null}
      </SettingsSection>

      <SettingsSection id="profile-projects" title={gt`Repositories & projects`}>
        <SettingsRow
          title={gt`Lock project list`}
          description={gt`Prevents the profile user from adding or deleting other folders on this host.`}
        >
          <Switch
            checked={projectsLocked}
            disabled={!canWrite}
            onCheckedChange={setProjectsLocked}
          />
        </SettingsRow>

        <div className="space-y-3 px-4 py-3">
          {hostProjects.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                <T>Host projects</T>
              </p>
              {hostProjects.map((hostProject) => {
                const folders = hostProject.trackedFolders ?? [];
                const assigned = projects.find(
                  (entry) => entry.workspaceRoot === hostProject.workspaceRoot,
                );
                const allFolderPaths = folders.map((folder) => folder.path);
                return (
                  <div key={hostProject.id} className="rounded-md border p-2.5">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <Checkbox
                        checked={assigned !== undefined}
                        disabled={!canWrite}
                        onCheckedChange={(checked) =>
                          toggleHostProject(hostProject, checked === true)
                        }
                      />
                      <span>{hostProject.title}</span>
                      <span className="truncate text-xs font-normal text-muted-foreground">
                        {hostProject.workspaceRoot}
                      </span>
                    </label>
                    {assigned && folders.length > 0 ? (
                      <div className="mt-2 grid grid-cols-1 gap-1.5 ps-6 sm:grid-cols-2">
                        {folders.map((folder) => {
                          const folderIncluded =
                            assigned.trackedFolderPaths === undefined ||
                            assigned.trackedFolderPaths.includes(folder.path);
                          return (
                            <label
                              key={folder.path}
                              className="flex items-center gap-2 text-xs text-muted-foreground"
                            >
                              <Checkbox
                                checked={folderIncluded}
                                disabled={!canWrite}
                                onCheckedChange={(checked) =>
                                  toggleSubFolder(
                                    hostProject.workspaceRoot,
                                    folder.path,
                                    allFolderPaths,
                                    checked === true,
                                  )
                                }
                              />
                              <span className="truncate">{folder.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {projects
            .filter(
              (entry) => !hostProjects.some((host) => host.workspaceRoot === entry.workspaceRoot),
            )
            .map((extra) => (
              <div
                key={extra.workspaceRoot}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{extra.title}</div>
                  <div className="truncate text-muted-foreground">{extra.workspaceRoot}</div>
                </div>
                {canWrite ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setProjects(
                        projects.filter((entry) => entry.workspaceRoot !== extra.workspaceRoot),
                      )
                    }
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            ))}

          {canWrite ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <div className="w-40">
                <Input
                  nativeInput
                  placeholder={gt`Project name`}
                  value={customProjectTitle}
                  onChange={(event) => setCustomProjectTitle(event.currentTarget.value)}
                />
              </div>
              <div className="min-w-52 flex-1">
                <Input
                  nativeInput
                  placeholder={gt`/path/to/repository`}
                  value={customProjectRoot}
                  onChange={(event) => setCustomProjectRoot(event.currentTarget.value)}
                />
              </div>
              <Button size="xs" variant="outline" onClick={addCustomProject}>
                <PlusIcon className="size-3.5" />
                <T>Add path</T>
              </Button>
            </div>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection id="profile-providers" title={gt`Providers, guardrails & Git identity`}>
        <SettingsRow
          title={gt`Allowed providers`}
          description={gt`Uncheck a provider to hide it from this profile.`}
        >
          <div className="flex flex-wrap justify-end gap-3">
            {CONFIGURABLE_DRIVERS.map(({ driver, label: driverLabel }) => {
              const checked = allowedDrivers.length === 0 || allowedDrivers.includes(driver);
              return (
                <label key={driver} className="flex items-center gap-1.5 text-xs">
                  <Checkbox
                    checked={checked}
                    disabled={!canWrite}
                    onCheckedChange={(next) => toggleDriver(driver, next === true)}
                  />
                  <span>{driverLabel}</span>
                </label>
              );
            })}
          </div>
        </SettingsRow>

        <SettingsRow
          title={gt`Maximum agent access mode`}
          description={gt`Caps the highest permission level any thread in this profile can run with.`}
        >
          <div className="w-56">
            <Select
              value={maxRuntimeMode}
              disabled={!canWrite}
              onValueChange={(value) => {
                if (value) setMaxRuntimeMode(value as "unrestricted" | RuntimeMode);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {RUNTIME_MODE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {m(option.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </SettingsRow>

        <SettingsRow
          title={gt`Default new threads to isolated worktrees`}
          description={gt`Keeps collaborator branches isolated from your primary checkout.`}
        >
          <Switch
            checked={defaultThreadEnvMode === "worktree"}
            disabled={!canWrite}
            onCheckedChange={(checked) => setDefaultThreadEnvMode(checked ? "worktree" : "local")}
          />
        </SettingsRow>

        <SettingsRow
          title={gt`Git author & GitHub CLI`}
          description={
            profile.githubAccount
              ? gt`GitHub CLI authenticated as @${profile.githubAccount}.`
              : gt`Sets GIT_AUTHOR_* / GIT_COMMITTER_* and isolated GH_CONFIG_DIR.`
          }
        >
          <div className="flex flex-wrap justify-end gap-2">
            <div className="w-36">
              <Input
                nativeInput
                disabled={!canWrite}
                placeholder={gt`Author name`}
                value={gitAuthorName}
                onChange={(event) => setGitAuthorName(event.currentTarget.value)}
              />
            </div>
            <div className="w-56">
              <Input
                nativeInput
                disabled={!canWrite}
                placeholder={gt`Author email`}
                value={gitAuthorEmail}
                onChange={(event) => setGitAuthorEmail(event.currentTarget.value)}
              />
            </div>
            <div className="w-52">
              <Input
                nativeInput
                disabled={!canWrite}
                placeholder={gt`GH_CONFIG_DIR (optional)`}
                value={ghConfigDir}
                onChange={(event) => setGhConfigDir(event.currentTarget.value)}
              />
            </div>
          </div>
        </SettingsRow>

        <div className="space-y-2 px-4 py-3">
          <div className="text-sm font-medium text-foreground">
            <T>Profile instructions</T>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Automatically included across Claude Code, Codex, Antigravity, and other providers in
              this profile.
            </T>
          </p>
          <Textarea
            disabled={!canWrite}
            rows={6}
            placeholder={gt`e.g. You are assisting Emile (esiersjamieson). Work only on assigned repos, never auto-merge, and use task-named simulators...`}
            value={instructions}
            onChange={(event) => setInstructions(event.currentTarget.value)}
          />
        </div>
      </SettingsSection>
    </div>
  );
}

function CreateProfileDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (input: {
    readonly label: string;
    readonly networkMode: ProfileNetworkMode;
    readonly browserMode: ProfileBrowserMode;
    readonly passwordLogin?: { readonly username: string; readonly password: string };
  }) => Promise<string | null>;
}) {
  const gt = useGT();
  const [label, setLabel] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [exposeNetwork, setExposeNetwork] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!label.trim()) return;
    setSubmitting(true);
    setError(null);
    const nextError = await onSubmit({
      label: label.trim(),
      networkMode: exposeNetwork ? "tailscale-lan" : "loopback",
      browserMode: "desktop-isolated",
      ...(username.trim() && password.length >= 4
        ? { passwordLogin: { username: username.trim(), password } }
        : {}),
    });
    setSubmitting(false);
    if (nextError) {
      setError(nextError);
      return;
    }
    setLabel("");
    setUsername("");
    setPassword("");
    setExposeNetwork(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>New collaborator profile</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Creates an isolated T3 Code environment on this host with its own threads, worktrees,
              and isolated shared browser partition.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="new-profile-label">
                <T>Profile name</T>
              </label>
              <Input
                id="new-profile-label"
                nativeInput
                placeholder={gt`e.g. TRAIND (Emile)`}
                value={label}
                onChange={(event) => setLabel(event.currentTarget.value)}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="new-profile-user">
                  <T>Direct login username (optional)</T>
                </label>
                <Input
                  id="new-profile-user"
                  nativeInput
                  placeholder={gt`e.g. emile`}
                  value={username}
                  onChange={(event) => setUsername(event.currentTarget.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="new-profile-pass">
                  <T>Password (min 4 chars)</T>
                </label>
                <Input
                  id="new-profile-pass"
                  nativeInput
                  type="password"
                  placeholder={gt`Optional`}
                  value={password}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                />
              </div>
            </div>
            <label className="flex items-center justify-between gap-3 text-xs">
              <span>
                <T>Expose on Tailscale / LAN immediately</T>
              </span>
              <Switch checked={exposeNetwork} onCheckedChange={setExposeNetwork} />
            </label>
            {error ? (
              <Alert variant="error">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={submitting || !label.trim()}
            onClick={() => void handleSubmit()}
          >
            {submitting ? gt`Creating...` : gt`Create profile`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function AdoptProfileDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (input: {
    readonly baseDir: string;
    readonly label?: string;
    readonly browserMode: ProfileBrowserMode;
  }) => Promise<string | null>;
}) {
  const gt = useGT();
  const [baseDir, setBaseDir] = useState("~/.t3-traind-emile");
  const [label, setLabel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!baseDir.trim()) return;
    setSubmitting(true);
    setError(null);
    const nextError = await onSubmit({
      baseDir: baseDir.trim(),
      ...(label.trim() ? { label: label.trim() } : {}),
      browserMode: "desktop-isolated",
    });
    setSubmitting(false);
    if (nextError) {
      setError(nextError);
      return;
    }
    setLabel("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Adopt existing T3 directory</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Imports an existing T3 Code home directory (preserving its threads, worktrees, GitHub
              CLI config, and T3 Connect link) under this host&apos;s Profile manager.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="adopt-profile-dir">
                <T>Directory path</T>
              </label>
              <Input
                id="adopt-profile-dir"
                nativeInput
                placeholder="~/.t3-traind-emile"
                value={baseDir}
                onChange={(event) => setBaseDir(event.currentTarget.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="adopt-profile-label">
                <T>Display name (optional)</T>
              </label>
              <Input
                id="adopt-profile-label"
                nativeInput
                placeholder={gt`e.g. TRAIND (Jeff)`}
                value={label}
                onChange={(event) => setLabel(event.currentTarget.value)}
              />
            </div>
            {error ? (
              <Alert variant="error">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={submitting || !baseDir.trim()}
            onClick={() => void handleSubmit()}
          >
            {submitting ? gt`Adopting...` : gt`Adopt profile`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ProfileBrowserInspectorDialog({
  profile,
  profileEnvironmentId,
  onClose,
}: {
  readonly profile: ProfileSummary;
  readonly profileEnvironmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [urlInput, setUrlInput] = useState("https://");
  const [activeUrl, setActiveUrl] = useState("about:blank");
  // Strictly keyed to the profile's own environmentId so cookies and logins stay isolated.
  const config = usePreviewWebviewConfig(profileEnvironmentId, "default");

  const navigate = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setActiveUrl(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  };

  return (
    <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Isolated browser: ${profile.config.label}`}</DialogTitle>
          <DialogDescription>
            <T>
              Cookies and saved logins entered here belong strictly to this profile&apos;s isolated
              partition and are never shared with your own browser.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                navigate();
              }}
            >
              <Input
                nativeInput
                value={urlInput}
                onChange={(event) => setUrlInput(event.currentTarget.value)}
                placeholder="https://..."
              />
              <Button size="sm" type="submit">
                <T>Go</T>
              </Button>
            </form>
            <div className="h-[460px] w-full overflow-hidden rounded-md border bg-background">
              {config ? (
                <webview
                  src={activeUrl}
                  partition={config.partition}
                  preload={config.preloadUrl ?? undefined}
                  webpreferences={config.webPreferences}
                  className="size-full"
                />
              ) : (
                <div className="flex size-full items-center justify-center text-xs text-muted-foreground">
                  <T>Preparing isolated browser partition...</T>
                </div>
              )}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
