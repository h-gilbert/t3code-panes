import { createRef, useState } from "react";
import { act, render } from "../../test/render";
import { page } from "vite-plus/test/browser";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";

import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

it.each(["none", "editor", "react"])(
  "opens the citation comment editor when the prompt clear is pending in %s",
  async (pendingClear) => {
    const source = document.createElement("div");
    source.textContent = "Selected assistant text";
    document.body.append(source);
    const range = document.createRange();
    range.selectNodeContents(source);
    const editorRef = createRef<ComposerPromptEditorHandle>();
    const citation: AssistantCitation = {
      version: 1,
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make("message"),
      text: "Selected assistant text",
      start: 0,
      end: 23,
      prefix: "",
      suffix: "",
    };
    const previousValue = "";
    const value = `${serializeAssistantCitation(citation)} `;
    function Harness() {
      const [prompt, setPrompt] = useState(
        pendingClear === "none" ? previousValue : "The previous prompt",
      );
      const [cursor, setCursor] = useState(0);
      const insert = () => {
        if (pendingClear === "editor") flushSync(() => setPrompt(""));
        editorRef.current!.requestCitationComment({
          previousValue: pendingClear === "react" ? "The previous prompt" : previousValue,
          value,
          citationStart: 0,
          insertedSpaces: { before: false, after: true },
          sourceAnchor: {
            source,
            viewport: document.body,
            range,
          },
        });
        setPrompt(value);
        setCursor(1);
      };
      return (
        <>
          <button type="button" onClick={insert}>
            Cite
          </button>
          <ComposerPromptEditor
            value={prompt}
            cursor={cursor}
            contextRecords={new Map()}
            skills={[]}
            disabled={false}
            placeholder="Message"
            onChange={(text, nextCursor) => {
              setPrompt(text);
              setCursor(nextCursor);
            }}
            onPaste={() => {}}
            editorRef={editorRef}
          />
        </>
      );
    }
    try {
      await using screen = await render(<Harness />);
      await screen.getByRole("button", { name: "Cite" }).click();
      expect(editorRef.current!.readSnapshot().value).toBe(value);
      await expect
        .element(page.getByRole("textbox", { name: "Comment on selected text" }))
        .toBeVisible();
    } finally {
      source.remove();
    }
  },
);

it("reads the cleared draft rather than the previous prompt while the editor update is pending", async () => {
  const editorRef = createRef<ComposerPromptEditorHandle>();
  function Harness() {
    const [prompt, setPrompt] = useState("The previous prompt");
    return (
      <>
        <button type="button" onClick={() => setPrompt("")}>
          Clear prompt
        </button>
        <ComposerPromptEditor
          value={prompt}
          cursor={0}
          contextRecords={new Map()}
          skills={[]}
          disabled={false}
          placeholder="Message"
          onChange={setPrompt}
          onPaste={() => {}}
          editorRef={editorRef}
        />
      </>
    );
  }
  await using screen = await render(<Harness />);
  const clear = screen.getByRole("button", { name: "Clear prompt" }).element() as HTMLButtonElement;
  await act(() => {
    flushSync(() => clear.click());
    expect(editorRef.current!.readSnapshot().value).toBe("");
  });
});
