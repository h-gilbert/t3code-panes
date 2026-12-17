// oxlint-disable effecttsgo/node-builtin-import -- Test fixture temp directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";

import {
  clearPasswordAuthRecord,
  hashPasswordCredential,
  readPasswordAuthRecord,
  verifyPasswordCredential,
  writePasswordAuthRecord,
} from "./PasswordAuthStore.ts";

describe("PasswordAuthStore", () => {
  it("verifies matching credentials case-insensitively on username and rejects wrong passwords", () => {
    const record = hashPasswordCredential({
      username: "Emile",
      password: "correct-horse-battery-staple",
    });

    expect(verifyPasswordCredential(record, "emile", "correct-horse-battery-staple")).toBe(true);
    expect(verifyPasswordCredential(record, "  EMILE  ", "correct-horse-battery-staple")).toBe(
      true,
    );
    expect(verifyPasswordCredential(record, "emile", "wrong-password")).toBe(false);
    expect(verifyPasswordCredential(record, "hamish", "correct-horse-battery-staple")).toBe(false);
  });

  it.effect("writes, reads, and clears password records atomically on disk", () =>
    Effect.gen(function* () {
      const tempDir = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-password-auth-")),
      );
      try {
        expect(yield* readPasswordAuthRecord(tempDir)).toBeUndefined();

        const written = yield* writePasswordAuthRecord(tempDir, {
          username: "emile",
          password: "s3cret-password",
        });
        expect(written.username).toBe("emile");

        const loaded = yield* readPasswordAuthRecord(tempDir);
        expect(loaded).toBeDefined();
        expect(verifyPasswordCredential(loaded!, "emile", "s3cret-password")).toBe(true);
        expect(verifyPasswordCredential(loaded!, "emile", "nope")).toBe(false);

        yield* clearPasswordAuthRecord(tempDir);
        expect(yield* readPasswordAuthRecord(tempDir)).toBeUndefined();
      } finally {
        yield* Effect.promise(() => NodeFSP.rm(tempDir, { recursive: true, force: true }));
      }
    }),
  );
});
