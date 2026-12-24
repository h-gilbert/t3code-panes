import { describe, expect, it } from "vite-plus/test";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  resolveWorkspaceDraftThreadRef,
  resolveWorkspacePaneHeaderProject,
  resolveWorkspacePaneThreadTitle,
} from "./workspacePaneTitle";

describe("resolveWorkspacePaneThreadTitle", () => {
  it("uses the shell title when cached detail metadata is stale", () => {
    const staleDetail = { title: "this is a test, just return something simple" };

    expect(resolveWorkspacePaneThreadTitle(staleDetail, { title: "Simple Test" })).toBe(
      "Simple Test",
    );
  });

  it("falls back to detail while the shell is loading", () => {
    expect(resolveWorkspacePaneThreadTitle({ title: "Cached thread" }, null)).toBe("Cached thread");
  });

  it("has no title while both thread records are loading", () => {
    expect(resolveWorkspacePaneThreadTitle(null, null)).toBeNull();
  });
});

describe("resolveWorkspaceDraftThreadRef", () => {
  const environmentId = EnvironmentId.make("environment-local");
  const threadId = ThreadId.make("thread-draft");

  it("discovers the server thread created from a workspace draft", () => {
    const threadRef = { environmentId, threadId };

    expect(
      resolveWorkspaceDraftThreadRef({ environmentId, threadId, promotedTo: null }, [
        {
          environmentId: EnvironmentId.make("environment-remote"),
          threadId,
        },
        threadRef,
      ]),
    ).toBe(threadRef);
  });

  it("uses the explicit promotion while the shell index catches up", () => {
    const promotedTo = { environmentId, threadId };

    expect(
      resolveWorkspaceDraftThreadRef(
        {
          environmentId,
          threadId: ThreadId.make("thread-old"),
          promotedTo,
        },
        [],
      ),
    ).toBe(promotedTo);
  });
});

describe("resolveWorkspacePaneHeaderProject", () => {
  const localEnv = EnvironmentId.make("environment-local");
  const profileEnv = EnvironmentId.make("environment-emile");
  const clocktowerLocalId = ProjectId.make("clocktower-local");
  const clocktowerProfileId = ProjectId.make("clocktower-emile");
  const gateDeskId = ProjectId.make("gate-desk");
  const profileOnlyId = ProjectId.make("emile-only");
  const projects = [
    {
      projectKey: "clocktower",
      displayName: "Clocktower",
      memberProjectRefs: [
        { environmentId: localEnv, projectId: clocktowerLocalId },
        { environmentId: profileEnv, projectId: clocktowerProfileId },
      ],
    },
    {
      projectKey: "gate-desk",
      displayName: "Gate desk",
      memberProjectRefs: [{ environmentId: localEnv, projectId: gateDeskId }],
    },
    {
      projectKey: "emile-only",
      displayName: "Emile repo",
      memberProjectRefs: [{ environmentId: profileEnv, projectId: profileOnlyId }],
    },
  ];

  it("resolves a profile draft or thread project when no pane project is selected", () => {
    expect(
      resolveWorkspacePaneHeaderProject({
        projects,
        selectedProjectKey: null,
        targetProjectRef: { environmentId: profileEnv, projectId: clocktowerProfileId },
      })?.displayName,
    ).toBe("Clocktower");
  });

  it("resolves a profile-only project that stays out of the admin project menu", () => {
    expect(
      resolveWorkspacePaneHeaderProject({
        projects,
        selectedProjectKey: null,
        targetProjectRef: { environmentId: profileEnv, projectId: profileOnlyId },
      })?.displayName,
    ).toBe("Emile repo");
  });

  it("prefers the active target project over a previously selected pane project", () => {
    expect(
      resolveWorkspacePaneHeaderProject({
        projects,
        selectedProjectKey: "gate-desk",
        targetProjectRef: { environmentId: profileEnv, projectId: clocktowerProfileId },
      })?.displayName,
    ).toBe("Clocktower");
  });

  it("falls back to the pane's selected project while the target thread is loading", () => {
    expect(
      resolveWorkspacePaneHeaderProject({
        projects,
        selectedProjectKey: "gate-desk",
        targetProjectRef: null,
      })?.displayName,
    ).toBe("Gate desk");
  });
});
