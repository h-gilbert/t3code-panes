import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { ProjectFavicon, type ProjectFaviconProject } from "./ProjectFavicon";
import "../index.css";

const state = vi.hoisted(() => ({
  favicon: undefined as Atom.Atom<string | null> | undefined,
  faviconByCwd: new Map<string, Atom.Atom<string | null>>(),
  refresh: (() => {}) as () => void,
}));
vi.mock(import("../state/assets"), () => ({
  projectFaviconUrlAtom: Object.assign(
    (target: { readonly cwd: string }) => {
      const byCwd = state.faviconByCwd.get(target.cwd);
      if (byCwd) return byCwd;
      if (!state.favicon) throw new Error("Favicon resource not configured");
      return state.favicon;
    },
    { refresh: { label: "project-favicon-url:refresh", run: () => Effect.void } },
  ),
  refreshProjectFaviconUrl: () => state.refresh(),
}));

it("asks for a new URL when a remote icon's URL stops loading", async () => {
  const registry = AtomRegistry.make();
  const favicon = Atom.make<string | null>("http://127.0.0.1:9/api/assets/expired/favicon.svg");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
  const freshUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  state.favicon = favicon;
  state.refresh = () => registry.set(favicon, freshUrl);
  const project: ProjectFaviconProject = {
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: "/project",
    title: "Project",
    faviconPath: null,
    projectIcon: null,
  };
  try {
    await using screen = await render(
      <RegistryContext value={registry}>
        <ProjectFavicon project={project} />
      </RegistryContext>,
    );
    await expect
      .poll(() => screen.container.querySelector("img:not(.hidden)")?.getAttribute("src"))
      .toBe(freshUrl);
  } finally {
    URL.revokeObjectURL(freshUrl);
    registry.dispose();
  }
});

it("asks for a new URL only once when the new URL fails too", async () => {
  const registry = AtomRegistry.make();
  const favicon = Atom.make<string | null>("http://127.0.0.1:9/api/assets/expired/favicon.svg");
  const brokenUrl = "http://127.0.0.1:9/api/assets/broken/favicon.svg";
  let refreshes = 0;
  state.favicon = favicon;
  state.refresh = () => {
    refreshes += 1;
    registry.set(favicon, brokenUrl);
  };
  const project: ProjectFaviconProject = {
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: "/project",
    title: "Project",
    faviconPath: null,
    projectIcon: null,
  };
  try {
    await using screen = await render(
      <RegistryContext value={registry}>
        <ProjectFavicon project={project} />
      </RegistryContext>,
    );
    await vi.waitFor(() => {
      const image = screen.container.querySelector<HTMLImageElement>(`img[src="${brokenUrl}"]`);
      expect(image?.complete).toBe(true);
    });
    expect(refreshes).toBe(1);
  } finally {
    registry.dispose();
  }
});

it("shows the next project's icon when a group's own project has none", async () => {
  const registry = AtomRegistry.make();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
  const appIcon = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  state.faviconByCwd = new Map([
    ["/repo", Atom.make<string | null>(null)],
    ["/repo/apps/web", Atom.make<string | null>(appIcon)],
    ["/repo/apps/docs", Atom.make<string | null>(null)],
  ]);
  const project = (workspaceRoot: string, title: string): ProjectFaviconProject => ({
    environmentId: EnvironmentId.make("test"),
    workspaceRoot,
    title,
    faviconPath: null,
    projectIcon: null,
  });
  const root = project("/repo", "Sample Mono");
  try {
    await using screen = await render(
      <RegistryContext value={registry}>
        <ProjectFavicon project={root} fallbackProjects={[project("/repo/apps/web", "web")]} />
      </RegistryContext>,
    );
    await expect
      .poll(() => screen.container.querySelector("img:not(.hidden)")?.getAttribute("src"))
      .toBe(appIcon);

    await screen.rerender(
      <RegistryContext value={registry}>
        <ProjectFavicon project={root} fallbackProjects={[project("/repo/apps/docs", "docs")]} />
      </RegistryContext>,
    );
    expect(screen.container.querySelector("img")).toBeNull();
    expect(screen.container.querySelector("svg")).not.toBeNull();
  } finally {
    state.faviconByCwd = new Map();
    registry.dispose();
  }
});

it("keeps a remote icon's loading image hidden inside chat markdown", async () => {
  const registry = AtomRegistry.make();
  // Never answers, so the icon stays loading.
  state.favicon = Atom.make<string | null>("http://10.255.255.1/api/assets/large/favicon.svg");
  const project: ProjectFaviconProject = {
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: "/project",
    title: "Project",
    faviconPath: null,
    projectIcon: null,
  };
  try {
    await using screen = await render(
      <RegistryContext value={registry}>
        <div className="chat-markdown">
          <ProjectFavicon project={project} className="size-[1em]" />
        </div>
      </RegistryContext>,
    );
    const loading = screen.container.querySelector("img.hidden");
    expect(loading).not.toBeNull();
    expect(getComputedStyle(loading!).display).toBe("none");
  } finally {
    registry.dispose();
  }
});
