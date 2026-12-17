import { useLayoutEffect } from "react";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { limitRecentSidebarThreads } from "../components/Sidebar.logic";
import { orderSidebarThreads } from "./useSidebarOrderedThreads";

const threads = ["recent", "older", "oldest"];
const pinned = ["pinned"];
const working = ["working"];
const snoozed = ["snoozed"];
const settled = ["settled"];

function Probe({
  routeThread,
  maximum,
  onOrdered,
}: {
  routeThread: string | null;
  maximum: number;
  onOrdered: (value: string[]) => void;
}) {
  const visibleActiveThreads = limitRecentSidebarThreads({
    threads,
    maximum,
    activeThread: routeThread,
  });
  const value = orderSidebarThreads(pinned, visibleActiveThreads, working, snoozed, settled);
  useLayoutEffect(() => {
    onOrdered(value);
  });
  return null;
}

it("includes the newly opened thread outside the preview limit without a server update", async () => {
  let ordered: string[] = [];
  const onOrdered = (value: string[]) => {
    ordered = value;
  };
  // Pure hook ordering check; no router context needed.
  await using screen = await render(
    <Probe routeThread={null} maximum={1} onOrdered={onOrdered} />,
    { router: false },
  );
  expect(ordered).toEqual(["pinned", "recent", "working", "snoozed", "settled"]);

  await screen.rerender(<Probe routeThread="oldest" maximum={1} onOrdered={onOrdered} />);
  expect(ordered).toEqual(["pinned", "oldest", "working", "snoozed", "settled"]);

  await screen.rerender(<Probe routeThread={null} maximum={1} onOrdered={onOrdered} />);
  expect(ordered).toEqual(["pinned", "recent", "working", "snoozed", "settled"]);
});

it("updates selection and shortcut order when the preview limit changes", async () => {
  let ordered: string[] = [];
  const onOrdered = (value: string[]) => {
    ordered = value;
  };
  // Pure hook ordering check; no router context needed.
  await using screen = await render(
    <Probe routeThread={null} maximum={1} onOrdered={onOrdered} />,
    { router: false },
  );
  const initialOrder = ordered;
  await screen.rerender(<Probe routeThread={null} maximum={1} onOrdered={onOrdered} />);
  expect(ordered).toBe(initialOrder);

  await screen.rerender(<Probe routeThread={null} maximum={3} onOrdered={onOrdered} />);
  expect(ordered).toEqual(["pinned", "recent", "older", "oldest", "working", "snoozed", "settled"]);

  await screen.rerender(<Probe routeThread={null} maximum={1} onOrdered={onOrdered} />);
  expect(ordered).toEqual(["pinned", "recent", "working", "snoozed", "settled"]);
});
