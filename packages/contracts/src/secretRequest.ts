import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { SecretReference } from "./secretReference.ts";

export const CredentialRequest = Schema.Struct({
  name: TrimmedNonEmptyString,
  kind: Schema.Literals(["login", "secret"]),
  website: Schema.optional(TrimmedNonEmptyString),
  replace: Schema.optional(Schema.Boolean),
});
export type CredentialRequest = typeof CredentialRequest.Type;

export const CredentialMetadata = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["login", "secret"]),
  website: Schema.optional(Schema.String),
  scope: Schema.Literals(["project", "environment"]),
  projectId: ProjectId,
  /** Canonical Git repository of the granted project; matches that repository's projects on linked machines. */
  repositoryKey: Schema.optional(Schema.String),
  updatedAt: Schema.Number,
});
export type CredentialMetadata = typeof CredentialMetadata.Type;
export const CredentialsListResult = Schema.Struct({
  credentials: Schema.Array(CredentialMetadata),
});
export const CredentialRemoveInput = Schema.Struct({ id: TrimmedNonEmptyString });

/** The project a vault lookup is for: its id here, and its repository on any machine. */
export const CredentialCaller = Schema.Struct({
  projectId: ProjectId,
  repositoryKey: Schema.optional(TrimmedNonEmptyString),
});
export type CredentialCaller = typeof CredentialCaller.Type;

/** One vault operation a linked environment runs in this environment's vault. */
export const CredentialVaultPeerInput = Schema.Struct({
  op: Schema.Literals(["list", "get", "save", "remove"]),
  caller: Schema.optional(CredentialCaller),
  credential: Schema.optional(CredentialRequest),
  scope: Schema.optional(Schema.Literals(["project", "environment"])),
  value: Schema.optional(Schema.String),
  id: Schema.optional(TrimmedNonEmptyString),
});
export type CredentialVaultPeerInput = typeof CredentialVaultPeerInput.Type;
export const CredentialVaultPeerResult = Schema.Struct({
  credentials: Schema.optional(Schema.Array(CredentialMetadata)),
  value: Schema.optional(Schema.String),
});
export type CredentialVaultPeerResult = typeof CredentialVaultPeerResult.Type;

/** The http(s) page a secret card may open, or null for anything else. */
export function secretRequestPageUrl(value: string): URL | null {
  // React Native's URL has no `canParse`.
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.host !== "" ? url : null;
  } catch {
    return null;
  }
}

/** Server stores the value under a one-use SecretRef; the thread learns only status. */
export const SecretRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("save"),
      secret: Schema.String.check(Schema.isMinLength(1)),
      username: Schema.optional(TrimmedNonEmptyString),
      scope: Schema.optional(Schema.Literals(["project", "environment"])),
    }),
    /** A request with `fields`: one value per field name, with its exact bytes. */
    Schema.Struct({
      type: Schema.Literal("save"),
      values: Schema.Record(Schema.String, Schema.String.check(Schema.isMinLength(1))),
    }),
    Schema.Struct({ type: Schema.Literal("decline") }),
    /** Read once through a configured secret provider; only servers advertising `secretRequestReferences` accept it. */
    Schema.Struct({ type: Schema.Literal("reference"), reference: SecretReference }),
  ]),
});
export type SecretRequestAnswerInput = typeof SecretRequestAnswerInput.Type;

/** A key pasted into the composer, kept out of chat in an owner-only file like a `file` answer. */
export const SecretStorePastedInput = Schema.Union([
  Schema.Struct({
    threadId: ThreadId,
    value: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  }),
  /** Read once through a configured secret provider; only servers advertising `pastedSecretReferences` accept it. */
  Schema.Struct({ threadId: ThreadId, reference: SecretReference }),
]);
export type SecretStorePastedInput = typeof SecretStorePastedInput.Type;

export const SecretStorePastedResult = Schema.Struct({ file: Schema.String });
export type SecretStorePastedResult = typeof SecretStorePastedResult.Type;

/** What the agent reads when its card ends without a secret. */
export const SECRET_REQUEST_UNSAVED_NOTE = {
  declined:
    "The user declined. Don't ask for it in chat or another way; say what's blocked and go on without it.",
  cancelled:
    "The card closed with the run. Ask again with a new clientRequestId only if the secret is still needed.",
  timed_out:
    "No answer in time. Don't ask in chat; ask again with a new clientRequestId only if it is still needed.",
} as const;

/**
 * What the agent reads with a saved file. `sudo -S` reads the file only after pam_fprintd gives up,
 * and its prompt stays in the command's output.
 */
export const SECRET_FILE_NOTE =
  "If this is for `sudo -S`: first run `grep -r pam_fprintd /etc/pam.d; fprintd-list $USER` on its own, where sudo will run. If sudo uses pam_fprintd and a finger is enrolled, call `send_to_user` before each sudo: touch the fingerprint reader, or wait 30 seconds for the password to be used.";

const SECRET_REQUEST_FAILURE_MESSAGES = {
  load_failed: "Could not load the secret request.",
  not_found: "This secret request no longer exists.",
  already_answered: "This secret request was already answered.",
  fields_mismatch: "This request asks for different values. Update the app and try again.",
  agent_stopped: "The agent that asked has stopped, so this secret can't be used.",
  store_failed: "Could not store the secret.",
  reference_unreadable: "Could not read the secret from the secret provider.",
  record_failed: "Saved the secret, but could not update the request.",
  invalid_ref: "That secretRef is not valid.",
  read_failed: "Could not read the secret.",
  ref_unavailable:
    "That secretRef was already used or does not exist. Ask the user again with request_secret.",
  ref_expired: "That secretRef expired. Ask the user again with request_secret.",
  consume_failed: "Could not use that secretRef. Try again.",
  not_a_file_request:
    'The user did not save this secret for shell use. Ask again with request_secret and delivery: "file".',
  credential_not_found:
    "No saved login with that name is available to this project. Check credentials_list for the exact name.",
  credential_no_website:
    "That saved login has no website, so it cannot be autofilled. Ask the user to save it again with its sign-in website.",
  vault_unreadable:
    "The credential vault could not be decrypted, so it was not used. Its saved credentials must be entered again.",
  vault_storage_failed: "Could not read or write the credential vault file.",
  vault_host_failed: "Could not use the shared credential vault on the linked browser host.",
  username_required: "Enter the login username or email.",
} as const;

export const SecretRequestFailureReason = Schema.Literals(
  Object.keys(SECRET_REQUEST_FAILURE_MESSAGES) as Array<
    keyof typeof SECRET_REQUEST_FAILURE_MESSAGES
  >,
);
export type SecretRequestFailureReason = typeof SecretRequestFailureReason.Type;

export class SecretRequestError extends Schema.TaggedError<SecretRequestError>()(
  "SecretRequestError",
  {
    reason: SecretRequestFailureReason,
    /** What failed, in words safe to show an agent; never a secret value. */
    detail: Schema.optionalKey(Schema.String),
    /** The secret provider a `reference_unreadable` answer named. */
    provider: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.reason === "reference_unreadable" && this.provider !== undefined) {
      return `Could not read the secret from the secret provider "${this.provider}". Unlock it and try again, or enter the value.`;
    }
    const base = SECRET_REQUEST_FAILURE_MESSAGES[this.reason];
    return this.detail === undefined ? base : `${base} ${this.detail}`;
  }
}
