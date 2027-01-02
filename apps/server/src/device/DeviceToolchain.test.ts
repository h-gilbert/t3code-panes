import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import {
  deviceToolVersions,
  DEVICE_HUB_VERSION,
  ensureAgentDeviceKeepAppPatch,
  ensureDeviceHub,
  isDeviceHubInstalled,
} from "./DeviceToolchain.ts";

it.effect("failed installation cleans staging and exposes only a safe failure message", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-device-install-" });
    const result = {
      code: ChildProcessSpawner.ExitCode(1),
      stdout: "",
      stderr: "registry rejected https://private:credential@example.test/package",
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutInvalidUtf8: false,
      stderrInvalidUtf8: false,
    };
    const error = yield* ensureDeviceHub(baseDir).pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, {
        run: () => Effect.succeed(result),
      }),
      Effect.flip,
    );
    expect(error.message).toBe(
      "Installing expo-device-hub failed while running npm install (exit code 1).",
    );
    expect(error.cause).toBe(result);
    expect(yield* isDeviceHubInstalled(baseDir)).toBe(false);
    expect(yield* fs.readDirectory(path.join(baseDir, "tools", "expo-device-hub"))).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("inventory reports only completed versions without installing the required version", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fs.makeTempDirectoryScoped();
    for (const [version, sentinel] of [
      ["0.9.0", "0.9.0"],
      [DEVICE_HUB_VERSION, "wrong"],
      [".staging-123", ".staging-123"],
    ]) {
      const dir = path.join(base, "tools", "expo-device-hub", version!);
      yield* fs.makeDirectory(path.join(dir, "node_modules/expo-device-hub/dist/server"), {
        recursive: true,
      });
      yield* fs.writeFileString(
        path.join(dir, "node_modules/expo-device-hub/dist/server/cli.mjs"),
        "",
      );
      yield* fs.writeFileString(path.join(dir, ".install-complete"), sentinel!);
    }
    const tools = yield* deviceToolVersions(base);
    expect(tools?.hub).toEqual({
      requiredVersion: DEVICE_HUB_VERSION,
      installedVersions: ["0.9.0"],
      runningVersion: null,
    });
    expect(tools?.agent.installedVersions).toEqual([]);
    expect(yield* isDeviceHubInstalled(base)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("patches agent-device 0.22.0 idempotently to support --keep-app on close", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const installDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agent-patch-" });
    const srcDir = path.join(installDir, "node_modules", "agent-device", "dist", "src");
    yield* fs.makeDirectory(srcDir, { recursive: true });
    yield* fs.writeFileString(
      path.join(srcDir, "flag-registry.js"),
      "const F=[{key:`shutdown`,names:[`--shutdown`],type:`boolean`,usageLabel:`--shutdown`,usageDescription:`close, disconnect: also shut down the session device where supported; a Limrun instance agent-device created is deleted with its data, an attached one keeps running. close also releases a lease or attachment kept on close`,projectConfig:!0,recorded:!1}];",
    );
    yield* fs.writeFileString(
      path.join(srcDir, "src2.js"),
      "const a={shutdown:I(`Shutdown the session/device where supported, even one this session did not boot.`),saveScript:1};const ms={positionalArgs:[`app?`],allowedFlags:[`saveScript`,`force`,`shutdown`]};const _s=(e,t)=>({...b(t),app:e[0],shutdown:t.shutdown,saveScript:t.saveScript,force:t.force});const d={relaunch:e.relaunch,shutdown:e.shutdown,saveScript:e.saveScript};",
    );
    yield* fs.writeFileString(
      path.join(srcDir, "session2.js"),
      "function Po(e,t){if(e.positionals&&e.positionals.length>0)return e.positionals;if(ur(t))return[];if(t.appProvenance!==`attached`)return t.appBundleId?[t.appBundleId]:void 0}",
    );

    expect(yield* ensureAgentDeviceKeepAppPatch(installDir)).toBe(true);
    // Second run is a clean no-op.
    expect(yield* ensureAgentDeviceKeepAppPatch(installDir)).toBe(true);
    expect(yield* fs.readFileString(path.join(srcDir, "flag-registry.js"))).toContain(
      "`--keep-app`",
    );
    expect(yield* fs.readFileString(path.join(srcDir, "src2.js"))).toContain("keepApp:t.keepApp");
    expect(yield* fs.readFileString(path.join(srcDir, "session2.js"))).toContain(
      "if(e.flags?.keepApp===!0)return;",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
