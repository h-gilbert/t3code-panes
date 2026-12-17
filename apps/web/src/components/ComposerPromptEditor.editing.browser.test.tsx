import { createRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

it("keeps pasted text, line-break edits, and clearing in sync with the placeholder", async () => {
  const editorRef = createRef<ComposerPromptEditorHandle>();
  const pastedText = "Happy to talk these through if that's easier.\n\nThanks,\nHamish";
  function Harness() {
    const [prompt, setPrompt] = useState("");
    const [cursor, setCursor] = useState(0);
    return (
      <>
        <button onClick={() => setPrompt("")}>Clear</button>
        <output>{prompt}</output>
        <ComposerPromptEditor
          value={prompt}
          cursor={cursor}
          contextRecords={new Map()}
          skills={[]}
          disabled={false}
          placeholder="Write a message"
          onChange={(text, nextCursor) => {
            setPrompt(text);
            setCursor(nextCursor);
          }}
          onPaste={() => editorRef.current?.readSelectionRange()}
          onCommandKeyDown={() => {
            // ChatComposer reads the current prompt to resolve suggestions on Enter.
            editorRef.current?.readSnapshot();
            return false;
          }}
          editorRef={editorRef}
        />
      </>
    );
  }

  // Isolated editor editing test; no router context needed.
  await using screen = await render(<Harness />, { router: false });
  const editable = screen.container.querySelector<HTMLElement>('[contenteditable="true"]')!;
  await act(async () => editorRef.current!.focusAt(0));
  await act(async () => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", pastedText);
    editable.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  expect(screen.container.querySelector("output")!.textContent).toBe(pastedText);
  expect(screen.container.textContent).not.toContain("Write a message");
  await act(async () => {
    editable.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(screen.container.querySelector("output")!.textContent).toBe(`${pastedText}\n`);
  await act(async () => editorRef.current!.startTypingAtEnd("!"));
  expect(screen.container.querySelector("output")!.textContent).toBe(`${pastedText}\n!`);
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(editable.textContent).toBe("");
  expect(editorRef.current!.readSnapshot().value).toBe("");
  expect(screen.container.textContent).toContain("Write a message");
});
