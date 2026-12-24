import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { describe, expect, it } from "vite-plus/test";

import {
  buildManagedProfileRpcSocketUrl,
  snapshotToManagedTab,
} from "./ManagedProfileBrowserHosts";

describe("ManagedProfileBrowserHosts", () => {
  it("builds a /ws URL with wsTicket and orchestrationProtocol", () => {
    const httpUrl = new URL(
      buildManagedProfileRpcSocketUrl("http://127.0.0.1:3774", "rpc-ticket-123"),
    );
    expect(httpUrl.protocol).toBe("ws:");
    expect(httpUrl.pathname).toBe("/ws");
    expect(httpUrl.searchParams.get("wsTicket")).toBe("rpc-ticket-123");
    expect(httpUrl.searchParams.get("ticket")).toBeNull();
    expect(httpUrl.searchParams.get(ORCHESTRATION_PROTOCOL_QUERY_PARAM)).toBe(
      String(ORCHESTRATION_PROTOCOL_VERSION),
    );

    const httpsUrl = new URL(
      buildManagedProfileRpcSocketUrl("https://jeff.tail1ae2b4.ts.net:3774", "rpc-ticket-456"),
    );
    expect(httpsUrl.protocol).toBe("wss:");
    expect(httpsUrl.searchParams.get("wsTicket")).toBe("rpc-ticket-456");
  });

  it("maps non-headless server preview snapshots and ignores headless or desktop ones", () => {
    const baseSnapshot = {
      threadId: "thread-1",
      tabId: "tab-1",
      runtime: "server",
      headless: false,
      navStatus: { _tag: "Loaded", url: "https://developer.apple.com/enroll/" },
      viewport: { _tag: "fixed", width: 1440, height: 900 },
      profileId: "default",
      browserScope: undefined,
      colorScheme: "light",
      zoomFactor: 1,
    } as unknown as PreviewSessionSnapshot;

    const mapped = snapshotToManagedTab(
      EnvironmentId.make("443b5630-d1d4-4f02-8863-ef8ab69fd0fc"),
      "epoch-1",
      baseSnapshot,
    );
    expect(mapped).toMatchObject({
      key: "thread-1:tab-1",
      environmentId: "443b5630-d1d4-4f02-8863-ef8ab69fd0fc",
      threadId: "thread-1",
      tabId: "tab-1",
      initialUrl: "https://developer.apple.com/enroll/",
      width: 1440,
      height: 900,
    });

    expect(
      snapshotToManagedTab(EnvironmentId.make("443b5630-d1d4-4f02-8863-ef8ab69fd0fc"), "epoch-1", {
        ...baseSnapshot,
        headless: true,
      } as PreviewSessionSnapshot),
    ).toBeNull();

    expect(
      snapshotToManagedTab(EnvironmentId.make("443b5630-d1d4-4f02-8863-ef8ab69fd0fc"), "epoch-1", {
        ...baseSnapshot,
        runtime: "desktop",
      } as PreviewSessionSnapshot),
    ).toBeNull();
  });
});
