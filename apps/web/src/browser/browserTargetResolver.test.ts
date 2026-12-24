import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const readPreparedConnection = vi.fn();
const env = vi.hoisted(() => ({ isElectron: false }));

vi.mock("~/state/session", () => ({ readPreparedConnection }));
vi.mock("~/env", () => env);

describe("browser target resolver", () => {
  beforeEach(() => readPreparedConnection.mockReset());

  it("maps environment ports onto a private network host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "environment-port",
        port: 5173,
        path: "/dashboard",
      }),
    ).toEqual({
      requestedUrl: "http://localhost:5173/dashboard",
      resolvedUrl: "http://192.168.1.25:5173/dashboard",
      resolutionKind: "direct-private-network",
      environmentId: "environment-1",
    });
  });

  it("maps localhost URL navigation onto a remote Tailscale IPv4 host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://100.65.180.100:3773" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "http://localhost:5173/dashboard?mode=test#results",
      }),
    ).toEqual({
      requestedUrl: "http://localhost:5173/dashboard?mode=test#results",
      resolvedUrl: "http://100.65.180.100:5173/dashboard?mode=test#results",
      resolutionKind: "direct-private-network",
      environmentId: "environment-1",
    });
  });

  it("maps explicit IPv4 loopback navigation onto a private network environment", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.50:3773" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "http://127.0.0.1:5999/",
      }),
    ).toEqual({
      requestedUrl: "http://127.0.0.1:5999/",
      resolvedUrl: "http://192.168.1.50:5999/",
      resolutionKind: "direct-private-network",
      environmentId: "environment-1",
    });
  });

  it("preserves URL credentials when mapping localhost onto a remote host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://100.65.180.100:3773" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "http://user:p%40ss@localhost:5173/dashboard",
      }).resolvedUrl,
    ).toBe("http://user:p%40ss@100.65.180.100:5173/dashboard");
  });

  it("maps credentialed localhost URLs onto private IPv6 hosts", async () => {
    readPreparedConnection.mockReturnValue({
      httpBaseUrl: "http://[fd7a:115c:a1e0::53]:3773",
    });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "http://user:p%40ss@localhost:5173/dashboard?mode=test#results",
      }).resolvedUrl,
    ).toBe("http://user:p%40ss@[fd7a:115c:a1e0::53]:5173/dashboard?mode=test#results");
  });

  it("maps schemeless localhost navigation onto a remote environment host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "localhost:3000/app",
      }).resolvedUrl,
    ).toBe("http://192.168.1.25:3000/app");
  });

  it("refuses public relay hosts until the authenticated gateway exists", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "https://relay.example.com" });
    const { resolveBrowserNavigationTarget } = await import("./browserTargetResolver");
    expect(() =>
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "environment-port",
        port: 5173,
      }),
    ).toThrow(/authenticated preview gateway/);
    expect(() =>
      resolveBrowserNavigationTarget(EnvironmentId.make("environment-1"), {
        kind: "url",
        url: "http://localhost:5173",
      }),
    ).toThrow(/authenticated preview gateway/);
  });

  it("refuses a system-browser localhost URL the client has no route to", async () => {
    const { resolveReachableExternalServerUrl } = await import("./browserTargetResolver");
    const environmentId = EnvironmentId.make("environment-1");
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "https://relay.example.com" });
    expect(() =>
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs"),
    ).toThrow();
    expect(() => resolveReachableExternalServerUrl(environmentId, "http://[::]:8000/")).toThrow();
    readPreparedConnection.mockReturnValue(undefined);
    expect(() =>
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs"),
    ).toThrow();
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    expect(
      resolveReachableExternalServerUrl(environmentId, "http://localhost:3000/docs?x=1#top"),
    ).toBe("http://192.168.1.25:3000/docs?x=1#top");
    expect(resolveReachableExternalServerUrl(environmentId, "http://[::]:8000/")).toBe(
      "http://192.168.1.25:8000/",
    );
  });

  it("maps discovered loopback servers onto a remote environment host", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://192.168.1.25:3773" });
    const { resolveDiscoveredServerUrl } = await import("./browserTargetResolver");
    expect(
      resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3000/app"),
    ).toBe("http://192.168.1.25:3000/app");
  });

  it("keeps an explicit loopback host when the web client reaches the environment on loopback", async () => {
    readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://127.0.0.1:3773" });
    const { resolveReachableExternalServerUrl } = await import("./browserTargetResolver");
    const environmentId = EnvironmentId.make("environment-1");
    expect(
      resolveReachableExternalServerUrl(environmentId, "http://127.0.0.1:8081/config?q=1#top"),
    ).toBe("http://127.0.0.1:8081/config?q=1#top");
    expect(resolveReachableExternalServerUrl(environmentId, "http://[::1]:8081/config")).toBe(
      "http://[::1]:8081/config",
    );
    expect(resolveReachableExternalServerUrl(environmentId, "http://0.0.0.0:8081/config")).toBe(
      "http://localhost:8081/config",
    );
  });

  it("keeps localhost for servers on the desktop's own WSL or primary backend", async () => {
    // WSL NAT advertises a distro IP, but loopback-bound servers only answer on localhost.
    const { resolveDiscoveredServerUrl, resolveExternalServerUrl } =
      await import("./browserTargetResolver");
    env.isElectron = true;
    try {
      for (const target of [
        { _tag: "BearerConnectionTarget", connectionId: "local:wsl:Ubuntu" },
        { _tag: "PrimaryConnectionTarget" },
      ]) {
        readPreparedConnection.mockReturnValue({ httpBaseUrl: "http://172.24.66.27:3773", target });
        expect(
          resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/"),
        ).toBe("http://localhost:3001/");
      }
      readPreparedConnection.mockReturnValue({
        httpBaseUrl: "http://192.168.1.25:3773",
        target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" },
      });
      // The webview's partition tunnels to the environment; the system browser has no tunnel.
      expect(
        resolveDiscoveredServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/"),
      ).toBe("http://localhost:3001/");
      expect(resolveExternalServerUrl(EnvironmentId.make("environment-1"), "localhost:3001/")).toBe(
        "http://192.168.1.25:3001/",
      );
      readPreparedConnection.mockReturnValue({
        httpBaseUrl: "http://127.0.0.1:43123",
        target: { _tag: "SshConnectionTarget" },
      });
      expect(
        resolveExternalServerUrl(EnvironmentId.make("environment-1"), "http://[::1]:8081/config"),
      ).toBe("http://localhost:8081/config");
    } finally {
      env.isElectron = false;
    }
  });
});
