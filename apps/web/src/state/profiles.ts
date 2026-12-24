import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const profilesEnvironment = {
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:profiles:list",
    tag: WS_METHODS.profilesList,
    staleTimeMs: 10_000,
    idleTtlMs: 5 * 60_000,
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:create",
    tag: WS_METHODS.profilesCreate,
  }),
  adopt: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:adopt",
    tag: WS_METHODS.profilesAdopt,
  }),
  update: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:update",
    tag: WS_METHODS.profilesUpdate,
  }),
  delete: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:delete",
    tag: WS_METHODS.profilesDelete,
  }),
  start: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:start",
    tag: WS_METHODS.profilesStart,
  }),
  stop: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:stop",
    tag: WS_METHODS.profilesStop,
  }),
  restart: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:restart",
    tag: WS_METHODS.profilesRestart,
  }),
  setPassword: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:set-password",
    tag: WS_METHODS.profilesSetPassword,
  }),
  createPairingLink: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:create-pairing-link",
    tag: WS_METHODS.profilesCreatePairingLink,
  }),
  getBrowserHostSession: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:profiles:get-browser-host-session",
    tag: WS_METHODS.profilesGetBrowserHostSession,
  }),
} as const;
