import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type {
  ProfileAdoptInput,
  ProfileCreateInput,
  ProfileUpdatePatch,
} from "@t3tools/contracts/profiles";
import * as Effect from "effect/Effect";

import * as ProfileSupervisor from "../../../profiles/ProfileSupervisor.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ProfilesToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const mapProfileError = (
  error: ProfileSupervisor.ProfileOperationError,
): OrchestratorMcpFailure => {
  if (error._tag === "ProfileNotFoundError") {
    return invalid(error.message);
  }
  if (error.message.includes("policy does not allow")) {
    return new OrchestratorMcpFailure({
      code: "capability_denied",
      message: error.message,
    });
  }
  return new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: error.message,
  });
};

export const layer = McpToolAccess.toLayer(ProfilesToolkit, {
  t3_profiles_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const supervisor = yield* ProfileSupervisor.ProfileSupervisor;
      const profiles = yield* supervisor.list.pipe(Effect.mapError(mapProfileError));
      return { profiles };
    }),
  ),

  t3_profile_manage: McpToolAccess.writesEnvironment((input, check) =>
    Effect.gen(function* () {
      const { caller } = yield* check;
      const supervisor = yield* ProfileSupervisor.ProfileSupervisor;
      switch (input.action) {
        case "start": {
          const profile = yield* supervisor.start(input.id).pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "stop": {
          const profile = yield* supervisor.stop(input.id).pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "restart": {
          const profile = yield* supervisor
            .restart(input.id)
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "delete": {
          yield* supervisor
            .remove({
              id: input.id,
              ...(input.removeData !== undefined ? { removeData: input.removeData } : {}),
            })
            .pipe(Effect.mapError(mapProfileError));
          return { deleted: true };
        }
        case "create_pairing_link": {
          const pairingLink = yield* supervisor
            .createPairingLink(input.id)
            .pipe(Effect.mapError(mapProfileError));
          return { pairingLink };
        }
        case "clear_password": {
          const profile = yield* supervisor
            .setPassword({ id: input.id, clear: true })
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "set_password": {
          if (input.username === undefined || input.passwordSecretRef === undefined) {
            return yield* invalid(
              "Setting a profile password requires `username` and `passwordSecretRef` from `request_secret`.",
            );
          }
          const projectId = caller?.projectId;
          if (projectId === undefined) {
            return yield* invalid(
              "A `passwordSecretRef` can only be used from the thread that asked for it.",
            );
          }
          const secretRequests = yield* SecretRequests.SecretRequests;
          const password = yield* secretRequests
            .consume({ ref: input.passwordSecretRef, projectId })
            .pipe(Effect.mapError((error) => invalid(error.message)));
          const profile = yield* supervisor
            .setPassword({
              id: input.id,
              username: input.username,
              password: password.trim(),
            })
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
      }
    }),
  ),

  t3_profile_configure: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const supervisor = yield* ProfileSupervisor.ProfileSupervisor;
      const sharedFields = {
        ...(input.port !== undefined ? { port: input.port } : {}),
        ...(input.autoStart !== undefined ? { autoStart: input.autoStart } : {}),
        ...(input.networkMode !== undefined ? { networkMode: input.networkMode } : {}),
        ...(input.browserMode !== undefined ? { browserMode: input.browserMode } : {}),
        ...(input.projectsLocked !== undefined ? { projectsLocked: input.projectsLocked } : {}),
        ...(input.projects !== undefined ? { projects: input.projects } : {}),
        ...(input.allowedDrivers !== undefined ? { allowedDrivers: input.allowedDrivers } : {}),
        ...(input.defaultModelSelection !== undefined
          ? { defaultModelSelection: input.defaultModelSelection }
          : {}),
        ...(input.maxRuntimeMode !== undefined ? { maxRuntimeMode: input.maxRuntimeMode } : {}),
        ...(input.defaultThreadEnvMode !== undefined
          ? { defaultThreadEnvMode: input.defaultThreadEnvMode }
          : {}),
        ...(input.gitIdentity !== undefined ? { gitIdentity: input.gitIdentity } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
      };

      switch (input.mode) {
        case "create": {
          if (input.label === undefined) {
            return yield* invalid("Creating a profile requires `label`.");
          }
          const createInput: ProfileCreateInput = {
            label: input.label,
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
            ...sharedFields,
          };
          const profile = yield* supervisor
            .create(createInput)
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "adopt": {
          if (input.baseDir === undefined) {
            return yield* invalid("Adopting a profile requires `baseDir`.");
          }
          const adoptInput: ProfileAdoptInput = {
            baseDir: input.baseDir,
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
            ...sharedFields,
          };
          const profile = yield* supervisor
            .adopt(adoptInput)
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
        case "update": {
          if (input.id === undefined) {
            return yield* invalid("Updating a profile requires `id`.");
          }
          const patch: ProfileUpdatePatch = {
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...sharedFields,
          };
          const profile = yield* supervisor
            .update(input.id, patch)
            .pipe(Effect.mapError(mapProfileError));
          return { profile };
        }
      }
    }),
  ),
});
