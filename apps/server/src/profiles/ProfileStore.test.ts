// oxlint-disable effecttsgo/node-builtin-import -- Test fixture temp directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import {
  allocateProfilePort,
  layer as profileStoreLayer,
  ProfileStore,
  slugifyProfileLabel,
} from "./ProfileStore.ts";

describe("ProfileStore", () => {
  it("slugifies labels and allocates non-conflicting ports", () => {
    expect(slugifyProfileLabel("TRAIND (Emile)")).toBe("traind-emile");
    expect(allocateProfilePort(new Set([3774, 3775]), 3773)).toBe(3776);
  });

  it.effect(
    "creates, adopts, updates, and removes profiles without deleting adopted directories",
    () =>
      Effect.gen(function* () {
        const tempRoot = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-profile-store-")),
        );
        const hostBaseDir = NodePath.join(tempRoot, "host");
        const externalDir = NodePath.join(tempRoot, "existing-emile");
        yield* Effect.promise(() => NodeFSP.mkdir(externalDir, { recursive: true }));

        const testLayer = profileStoreLayer.pipe(
          Layer.provide(ServerConfig.ServerConfig.layerTest(tempRoot, hostBaseDir)),
          Layer.provide(NodeServices.layer),
          Layer.provide(Layer.succeed(HostProcess.Platform, "darwin")),
        );

        try {
          yield* Effect.gen(function* () {
            const store = yield* ProfileStore;

            const created = yield* store.create({ label: "Alex" });
            expect(created.slug).toBe("alex");
            expect(created.port).toBe(3774);
            expect(created.adopted).toBe(false);
            expect(created.browserMode).toBe("desktop-isolated");
            expect(created.projectsLocked).toBe(true);

            const adopted = yield* store.adopt(
              { baseDir: externalDir, label: "TRAIND (Jeff)" },
              { port: 3780, instructions: "Stay on TRAIND" },
            );
            expect(adopted.adopted).toBe(true);
            expect(adopted.port).toBe(3780);
            expect(adopted.instructions).toBe("Stay on TRAIND");

            const updated = yield* store.update(adopted.id, {
              networkMode: "tailscale-lan",
              projects: [{ title: "TRAIND", workspaceRoot: "/tmp/traind" }],
            });
            expect(updated.networkMode).toBe("tailscale-lan");
            expect(updated.projects).toHaveLength(1);

            yield* store.remove(adopted.id, { removeData: true });
            const remaining = yield* store.list;
            expect(remaining.map((entry) => entry.id)).toEqual([created.id]);

            // Adopted external directory must remain untouched even when removeData is true.
            const stat = yield* Effect.promise(() => NodeFSP.stat(externalDir));
            expect(stat.isDirectory()).toBe(true);
          }).pipe(Effect.provide(testLayer));
        } finally {
          yield* Effect.promise(() => NodeFSP.rm(tempRoot, { recursive: true, force: true }));
        }
      }),
  );
});
