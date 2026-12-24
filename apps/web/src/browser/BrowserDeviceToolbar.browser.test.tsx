import type { PreviewViewportSetting } from "@t3tools/contracts/preview";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { BrowserDeviceToolbar } from "./BrowserDeviceToolbar";

function Viewport({ width = 1920, height = 1080 }: { width?: number; height?: number }) {
  const [setting, setSetting] = useState<PreviewViewportSetting>({
    _tag: "freeform",
    width,
    height,
  });
  const [aspectRatio, setAspectRatio] = useState<number | null>(width / height);
  return (
    <>
      {setting._tag !== "fill" ? (
        <BrowserDeviceToolbar
          setting={setting}
          width={800}
          aspectRatio={aspectRatio}
          onAspectRatioChange={setAspectRatio}
          onChange={async (next) => setSetting(next)}
        />
      ) : null}
      <output aria-label="Saved viewport">
        {setting._tag === "fill" ? "fill" : `${setting.width} × ${setting.height}`}
      </output>
      <button type="button">Leave toolbar</button>
    </>
  );
}

it.each([{ width: 1920, height: 1080, axis: "width", typed: "2560", expected: "2560 × 1440" }])(
  "keeps each typed $axis digit until the locked size is committed",
  async (testCase) => {
    await using screen = await render(<Viewport {...testCase} />);
    const input = screen.getByRole("spinbutton", { name: `Viewport ${testCase.axis}` });
    await userEvent.clear(input);
    await userEvent.type(input, testCase.typed);
    await expect.element(input).toHaveValue(Number(testCase.typed));
    await screen.getByRole("button", { name: "Leave toolbar" }).click();
    await expect
      .element(screen.getByRole("status", { name: "Saved viewport" }))
      .toHaveTextContent(testCase.expected);
  },
);

it("keeps another client's resize when an untouched field loses focus", async () => {
  const onChange = vi.fn(async () => {});
  const toolbar = (width: number, height: number) => (
    <>
      <BrowserDeviceToolbar
        setting={{ _tag: "freeform", width, height }}
        width={800}
        aspectRatio={null}
        onAspectRatioChange={() => {}}
        onChange={onChange}
      />
      <button type="button">Leave toolbar</button>
    </>
  );
  await using screen = await render(toolbar(1280, 720));
  const input = screen.getByRole("spinbutton", { name: "Viewport width" });
  (input.element() as HTMLInputElement).focus();
  await screen.rerender(toolbar(1024, 768));
  await expect.element(input).toHaveValue(1024);
  (screen.getByRole("button", { name: "Leave toolbar" }).element() as HTMLButtonElement).focus();
  await expect.element(input).toHaveValue(1024);
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps labeled Ratio and Mobile buttons from overlapping and lets Fit window return to fill", async () => {
  await using screen = await render(<Viewport width={1020} height={760} />);
  const ratioButton = screen.getByRole("button", { name: "Unlock viewport aspect ratio" });
  const mobileButton = screen.getByRole("button", { name: "Use mobile viewport" });
  await expect.element(ratioButton).toBeVisible();
  await expect.element(mobileButton).toBeVisible();

  const ratioRect = ratioButton.element().getBoundingClientRect();
  const mobileRect = mobileButton.element().getBoundingClientRect();
  expect(ratioRect.right).toBeLessThanOrEqual(mobileRect.left);

  await screen.getByRole("combobox", { name: "Browser device preset" }).click();
  await screen.getByRole("option", { name: "Fit window" }).click();
  await expect
    .element(screen.getByRole("status", { name: "Saved viewport" }))
    .toHaveTextContent("fill");
});

it("applies a typed size when Enter is pressed", async () => {
  await using screen = await render(<Viewport width={1280} height={720} />);
  const input = screen.getByRole("spinbutton", { name: "Viewport width" });
  await userEvent.clear(input);
  await userEvent.type(input, "1024{Enter}");
  await expect.element(input).toHaveFocus();
  await expect
    .element(screen.getByRole("status", { name: "Saved viewport" }))
    .toHaveTextContent("1024 × 576");
});
