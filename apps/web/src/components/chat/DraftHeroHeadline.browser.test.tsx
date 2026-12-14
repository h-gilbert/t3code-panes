import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { TooltipProvider } from "~/components/ui/tooltip";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { getRouter } from "~/router";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { DraftHeroHeadline } from "./DraftHeroHeadline";
import { useUiStateStore } from "~/uiStateStore";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

it("the new-thread project picker follows the manual sidebar project order", async () => {
  using _environment = installFakeEnvironment([], {
    extraProjects: [
      { id: ProjectId.make("project-alpha"), title: "alpha" },
      { id: ProjectId.make("project-beta"), title: "beta" },
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    sidebarProjectSortOrder: "manual",
  });
  useUiStateStore.setState({
    projectOrder: [
      `${ENVIRONMENT_ID}:/workspace/beta`,
      `${ENVIRONMENT_ID}:/workspace/render`,
      `${ENVIRONMENT_ID}:/workspace/alpha`,
    ],
  });
  using _order = { [Symbol.dispose]: () => useUiStateStore.setState({ projectOrder: [] }) };
  const draftId = DraftId.make("draft-manual-order");
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  useComposerDraftStore.getState().setProjectDraftThreadId(projectRef, draftId);
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearDraftThread(draftId),
  };

  const router = getRouter(createMemoryHistory({ initialEntries: ["/workspace"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  // AppRoot connects the environment. Embedded workspace panes omit this headline.
  await using hero = await render(
    <I18nProvider>
      <AppAtomRegistryProvider>
        <TooltipProvider>
          <DraftHeroHeadline
            draftId={draftId}
            activeProjectRef={projectRef}
            activeProjectTitle="render"
          />
        </TooltipProvider>
      </AppAtomRegistryProvider>
    </I18nProvider>,
  );
  const trigger = hero.getByRole("combobox");
  await expect.element(trigger).toBeVisible();
  await userEvent.click(trigger);
  const betaOption = page.getByRole("option", { name: "beta", exact: true });
  const projectOptions = page.getByRole("listbox").filter({ has: betaOption }).getByRole("option");

  // The draft's own project leads; the rest keep the sidebar's order.
  await vi.waitFor(() => {
    expect(projectOptions.elements().map((option) => option.textContent)).toEqual([
      expect.stringMatching(/render$/),
      expect.stringMatching(/beta$/),
      expect.stringMatching(/alpha$/),
      "Add project",
    ]);
  });
});
it("starting without a project moves focus to the newly mounted No project trigger", async () => {
  const scratchProjectId = ProjectId.make("project-scratch");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: scratchProjectId, title: "scratch" }],
    scratchWorkspaceRoot: "/workspace/scratch",
  });
  using _scratchRpc = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.succeed({ projectId: scratchProjectId }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const emptyDraft = DraftId.make("draft-scratch-focus-empty");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), emptyDraft);

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${emptyDraft}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  function ScratchHero() {
    const scratchDraft = useComposerDraftStore(
      (state) =>
        state.getDraftThreadByProjectRef(scopeProjectRef(ENVIRONMENT_ID, scratchProjectId))
          ?.draftId,
    );
    const projectId = scratchDraft ? scratchProjectId : PROJECT_ID;
    return (
      <DraftHeroHeadline
        draftId={scratchDraft ?? emptyDraft}
        activeProjectRef={scopeProjectRef(ENVIRONMENT_ID, projectId)}
        activeProjectTitle={projectId === scratchProjectId ? "scratch" : "render"}
      />
    );
  }
  await using hero = await render(
    <I18nProvider>
      <AppAtomRegistryProvider>
        <TooltipProvider>
          <ScratchHero />
        </TooltipProvider>
      </AppAtomRegistryProvider>
    </I18nProvider>,
  );
  const startScratchButton = hero.getByRole("button", { name: "or start without a project" });
  await expect.element(startScratchButton).toBeVisible();
  startScratchButton.element().focus();
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByRole("heading", { name: "What should we work on?" }))
    .toBeVisible();
  await vi.waitFor(() => {
    const trigger = hero.container.querySelector<HTMLElement>("[data-draft-project-trigger]");
    expect(trigger?.textContent).toBe("No project");
    expect(document.activeElement).toBe(trigger);
  });
  await expect.element(page.getByRole("combobox", { name: "No project" })).toHaveFocus();
});

it("lays a right-to-left project name out right to left in the project tooltip", async () => {
  const rtlProjectId = ProjectId.make("project-rtl");
  const projectTitle = "مشروع لوحة التحكم الرئيسية (النسخة 2)";
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: rtlProjectId, title: projectTitle }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  const draftId = DraftId.make("draft-rtl-project-tooltip");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, rtlProjectId), draftId);

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const trigger = page.getByRole("combobox", { name: projectTitle });
  await expect.element(trigger).toBeVisible();
  await trigger.hover();

  const tooltip = page.getByText(projectTitle, { exact: true }).last();
  await vi.waitFor(() => {
    expect(tooltip.element().closest("[data-slot='tooltip-popup']")).not.toBeNull();
  });
  expect(tooltip.element().closest("[dir]")?.getAttribute("dir")).toBe("rtl");
});
