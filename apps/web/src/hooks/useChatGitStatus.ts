import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useRef } from "react";

import { environmentThreadDetails } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { chatGitStatusAtom, NO_CHAT_GIT_STATUS_ATOM, vcsEnvironment } from "../state/vcs";
import { useStableCallback } from "./useStableCallback";

const NO_WORKSPACE_MUTATION_ID_ATOM = Atom.make<string | null>(null);

/**
 * A chat view's Git status. One status subscription stays open for the checkout and each
 * workspace mutation asks for a local refresh, instead of resubscribing per finished tool.
 */
export function useChatGitStatus(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly threadKey: string | null;
  readonly detailRef: ScopedThreadRef | null;
}) {
  const { cwd, detailRef, environmentId, threadKey } = input;
  const statusAtom = cwd === null ? null : vcsEnvironment.status({ environmentId, input: { cwd } });
  const data = useAtomValue(statusAtom ? chatGitStatusAtom(statusAtom) : NO_CHAT_GIT_STATUS_ATOM);
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  const mutationIdAtom =
    detailRef === null
      ? NO_WORKSPACE_MUTATION_ID_ATOM
      : environmentThreadDetails.workspaceMutationIdAtom(detailRef);
  const resourceKey = JSON.stringify([environmentId, cwd, threadKey]);
  const handledToken = useRef<string | null>(null);
  // A listener alone does not compute the atom.
  useAtomMount(mutationIdAtom);
  // The id changes with each finished tool. Listening instead of reading it keeps the chat view
  // from rendering per tool call; the status is read fresh on mount, so only later ids refresh.
  // Stable, because a new listener would resubscribe on every render.
  const onMutation = useStableCallback((mutationId: string | null) => {
    if (cwd === null || mutationId === null) return;
    const token = `${resourceKey}\u0000${mutationId}`;
    if (token === handledToken.current) return;
    handledToken.current = token;
    void refreshStatus({ environmentId, input: { cwd, localOnly: true } });
  });
  useAtomSubscribe(mutationIdAtom, onMutation);
  return data;
}
