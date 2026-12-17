// oxlint-disable effecttsgo/node-builtin-import -- Uses Node crypto scrypt/timingSafeEqual for salted password hashing.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class PasswordAuthStoreError extends Schema.TaggedError<PasswordAuthStoreError>()(
  "PasswordAuthStoreError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} password authentication credentials.`;
  }
}

const PASSWORD_AUTH_FILE_NAME = "password-auth.json";

const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;

export const PasswordAuthRecord = Schema.Struct({
  version: Schema.Literal(1),
  username: Schema.String,
  saltHex: Schema.String,
  hashHex: Schema.String,
  updatedAt: Schema.String,
});
export type PasswordAuthRecord = typeof PasswordAuthRecord.Type;

const decodeRecordJson = Schema.decodeUnknownOption(Schema.fromJsonString(PasswordAuthRecord));
const encodeRecordJson = Schema.encodeSync(Schema.fromJsonString(PasswordAuthRecord));

function passwordAuthFilePath(secretsDir: string): string {
  return NodePath.join(secretsDir, PASSWORD_AUTH_FILE_NAME);
}

export function normalizeLoginUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function hashPasswordCredential(input: {
  readonly username: string;
  readonly password: string;
  readonly updatedAt?: string;
}): PasswordAuthRecord {
  const salt = NodeCrypto.randomBytes(32);
  const derived = NodeCrypto.scryptSync(input.password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
  });
  return {
    version: 1,
    username: input.username.trim(),
    saltHex: salt.toString("hex"),
    hashHex: derived.toString("hex"),
    updatedAt: input.updatedAt ?? DateTime.formatIso(DateTime.nowUnsafe()),
  };
}

export function verifyPasswordCredential(
  record: PasswordAuthRecord,
  username: string,
  password: string,
): boolean {
  const expectedUser = Buffer.from(normalizeLoginUsername(record.username), "utf8");
  const actualUser = Buffer.from(normalizeLoginUsername(username), "utf8");
  const userMatches =
    expectedUser.length === actualUser.length &&
    NodeCrypto.timingSafeEqual(expectedUser, actualUser);
  const salt = Buffer.from(record.saltHex, "hex");
  const expectedHash = Buffer.from(record.hashHex, "hex");
  if (salt.length === 0 || expectedHash.length !== SCRYPT_KEY_LENGTH) {
    return false;
  }
  const actualHash = NodeCrypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
  });
  const hashMatches = NodeCrypto.timingSafeEqual(expectedHash, actualHash);
  return userMatches && hashMatches;
}

export const readPasswordAuthRecord = Effect.fn("PasswordAuthStore.read")(function* (
  secretsDir: string,
) {
  return yield* Effect.tryPromise({
    try: async () => {
      const raw = await NodeFSP.readFile(passwordAuthFilePath(secretsDir), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (raw === undefined) return undefined;
      const decoded = decodeRecordJson(raw);
      return decoded._tag === "Some" ? decoded.value : undefined;
    },
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));
});

export const writePasswordAuthRecord = Effect.fn("PasswordAuthStore.write")(function* (
  secretsDir: string,
  input: { readonly username: string; readonly password: string },
) {
  const record = hashPasswordCredential(input);
  const filePath = passwordAuthFilePath(secretsDir);
  const tempPath = `${filePath}.${NodeCrypto.randomUUID()}.tmp`;
  yield* Effect.tryPromise({
    try: async () => {
      await NodeFSP.mkdir(secretsDir, { recursive: true, mode: 0o700 });
      await NodeFSP.writeFile(tempPath, `${encodeRecordJson(record)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      await NodeFSP.rename(tempPath, filePath);
      await NodeFSP.chmod(filePath, 0o600).catch(() => {});
    },
    catch: (cause) => new PasswordAuthStoreError({ operation: "write", cause }),
  });
  return record;
});

export const clearPasswordAuthRecord = Effect.fn("PasswordAuthStore.clear")(function* (
  secretsDir: string,
) {
  yield* Effect.tryPromise({
    try: async () => {
      await NodeFSP.rm(passwordAuthFilePath(secretsDir), { force: true });
    },
    catch: (cause) => new PasswordAuthStoreError({ operation: "clear", cause }),
  });
});
