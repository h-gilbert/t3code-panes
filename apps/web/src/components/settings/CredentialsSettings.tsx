import { useProjects } from "~/state/entities";
import { useAtomValue } from "@effect/atom-react";
import { AuthAccessReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export function CredentialsSettings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const projects = useProjects();
  const projectName = (id: string, repositoryKey?: string) =>
    projects.find((project) => project.environmentId === environmentId && project.id === id)
      ?.title ??
    repositoryKey ??
    gt`Unavailable project`;
  const canRead = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const query = useEnvironmentQuery(
    canRead ? serverEnvironment.credentials({ environmentId, input: {} }) : null,
  );
  const remove = useAtomCommand(serverEnvironment.removeCredential, {
    label: "revoke credential",
    reportFailure: false,
    reportDefect: false,
  });
  const canRemove = useAtomValue(serverEnvironment.removeCredential.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const revoke = async (id: string, name: string) => {
    if (
      !(await requestConfirmDialog(
        gt`Revoke ${{ name }}? Agents will need new credentials next time. Temporary copies already delivered to commands expire within 24 hours.`,
        { variant: "destructive" },
      ))
    )
      return;
    setBusy(true);
    setError(false);
    try {
      const result = await remove({ environmentId, input: { id } });
      if (result._tag === "Success") query.refresh();
      else setError(true);
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  if (!canRead) return null;
  return (
    <SettingsSection
      id="credential-vault"
      title={gt`Credentials`}
      headerAction={
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setError(false);
            query.refresh();
          }}
        >
          <T>Refresh</T>
        </Button>
      }
    >
      <SettingsRow
        title={gt`Give credentials privately in a thread`}
        description={gt`Ask an agent to save or update a login or token in a private card and pick which projects may reuse it. Stored on this environment or its linked browser host, separate from browser profiles.`}
      />
      {query.error !== null || error ? (
        <SettingsRow
          title={gt`Could not access credentials`}
          description={gt`Try refreshing or reconnecting to this environment.`}
        />
      ) : null}
      {query.data === null ? (
        <SettingsRow title={gt`Loading credentials…`} />
      ) : query.data.credentials.length === 0 ? (
        <SettingsRow title={gt`No saved credentials`} />
      ) : (
        query.data.credentials.map((entry) => {
          const kind = entry.kind === "login" ? gt`Login` : gt`Secret`;
          const scope =
            entry.scope === "environment"
              ? gt`All projects`
              : gt`Project: ${{ project: projectName(entry.projectId, entry.repositoryKey) }}`;
          return (
            <SettingsRow
              key={entry.id}
              title={entry.name}
              description={
                entry.website ? `${kind} · ${entry.website} · ${scope}` : `${kind} · ${scope}`
              }
              control={
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || !canRemove}
                  onClick={() => void revoke(entry.id, entry.name)}
                >
                  <T>Revoke</T>
                </Button>
              }
            />
          );
        })
      )}
    </SettingsSection>
  );
}
