import type { BrowserHostPartitionIsolation } from "@t3tools/contracts/profiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/**
 * Picks which environment owns the Electron partition and saved logins for a hosted webview.
 * Normal remote hosts share the host desktop's partitions (`"host"`); managed profiles isolate
 * cookies, storage, and credentials to their own `environmentId` (`"environment"`).
 */
export function resolveHostedBrowserPartitionEnvironmentId(input: {
  readonly threadEnvironmentId: EnvironmentId;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly serverDriven: boolean;
  readonly hostEnvironmentId: string | null | undefined;
  readonly partitionIsolation: BrowserHostPartitionIsolation | undefined;
}): EnvironmentId {
  const remoteHosted =
    input.primaryEnvironmentId !== null &&
    input.serverDriven &&
    input.hostEnvironmentId === input.primaryEnvironmentId &&
    input.threadEnvironmentId !== input.primaryEnvironmentId;
  if (remoteHosted && input.partitionIsolation !== "environment") {
    return input.primaryEnvironmentId;
  }
  return input.threadEnvironmentId;
}
