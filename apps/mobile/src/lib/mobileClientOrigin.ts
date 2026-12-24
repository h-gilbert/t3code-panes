import type { ExecutionEnvironmentCapabilities } from "@t3tools/contracts/environment";
import type { OrchestrationV2CreationSource } from "@t3tools/contracts/orchestrationV2";

export const mobileCreationSource: Extract<OrchestrationV2CreationSource, "mobile" | "ios"> =
  process.env.EXPO_OS === "ios" ? "ios" : "mobile";

export function resolveMobileCreationSource(
  capabilities: Pick<ExecutionEnvironmentCapabilities, "iosTurnOrigin"> | null | undefined,
  platform = process.env.EXPO_OS,
): "ios" | "mobile" {
  // Stock and older servers reject the private iOS origin instead of ignoring it.
  return platform === "ios" && capabilities?.iosTurnOrigin === true ? "ios" : "mobile";
}
