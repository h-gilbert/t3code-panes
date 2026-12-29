# Messages and context

Use the composer to send prompts, attach files, reference threads or pull requests, invoke skills, and steer or queue follow-ups.

## Limits and large pastes

- **Message length**: Up to 120,000 characters. Longer drafts stay in the composer and show how many characters to remove.
- **Large pastes**: Pasting 32 KiB+ of text (or any paste that would exceed the message limit) turns it into a text-file attachment so it doesn't bloat the prompt. Use `Cmd+Shift+V` (Apple) or `Ctrl+Shift+V` (Windows/Linux) to paste inline instead.

## Formatting

The composer renders Markdown live as you type and reveals raw markers when your cursor enters styled text. The agent receives the exact Markdown you typed.

- Disable live styling, list continuation and nesting, and wrapping of selected text in **Settings → Chat → Rich text composer**.
- Standard Markdown triggers (`- `, `1. `, `- [ ] `, `> `, `# `, `---`, and ` ``` ` + Enter) create lists, quotes, headings, rules, and code blocks.
- In lists/quotes, `Shift+Enter` continues (or exits on an empty line), and `Tab` / `Shift+Tab` indents or outdents.
- In code blocks, `Enter` keeps indentation, `Tab` / `Shift+Tab` indents selected lines, and closing ` ``` ` + Enter (or two blank lines) exits the block.

## Attach files

Attach up to **100 files** per message:

- **Images**: Up to 10 MiB each, 80 MiB total per message. HEIC/HEIF photos are converted to JPEG, and oversized photos are resized automatically.
- **Other files (including videos)**: Up to 50 MiB each (subject to environment limits). On web and desktop, you can attach files up to 2 GiB each on this computer or over a direct LAN or Tailscale connection. Video attachments pass a file path. Only [Antigravity](./providers-antigravity.md#skills-and-attachments) sends supported videos natively to Gemini models.

Files upload to the environment's machine as soon as you attach them, and all uploads must finish before sending. Provider and model limits still apply.

- **Web and desktop**: Drag, paste, or pick files. Reloading before an upload finishes requires re-attaching.
- **Mobile**: Pick files in the app or drag images in Android split screen. The system share sheet can also send files into builds with sharing enabled.

In the desktop app, when the thread's environment runs on this computer, drag a
folder onto the composer or choose **Folder…** from the attach button to add its
path. Nothing is uploaded, so there is no size limit; the agent reads the folder
in place.

See [images and videos](#images-and-videos-in-messages) for previewing and saving media.

## Send while the agent is working

Choose your default follow-up behavior in **Settings → Chat → Follow-up behavior**. Each client keeps its own setting.

- **Queue**: Saves the message on the server. On web and desktop it waits for the next completed tool call or the end of the turn, and delivery pauses while the agent needs approval or input.
- **Steer**: Injects the message into the running turn (when supported by the agent).

Shortcuts while a turn is running:

- **Opposite action**: `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) uses the non-default action. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`. On mobile, long-press the send button or use `Cmd/Ctrl+Return` on a hardware keyboard.
- **Send oldest queued message now**: `Ctrl+Enter` sends the first queued message immediately outside the terminal and other text inputs (including while typing in the composer on macOS, or when the composer is empty on Windows/Linux). `Cmd+Shift+Enter` (macOS) or `Ctrl+Shift+Enter` (Windows/Linux) works from anywhere outside the terminal, including while typing in the composer. Remap `thread.steerQueuedMessage` in **Settings → Keybindings**.

- **Edit most recently queued message**: `Option+Up` (macOS) or `Alt+Up` (Windows/Linux) at the start of the composer (`thread.editQueuedMessage`).

Slash commands (such as `/compact` or `/context`) wait for the current turn to finish rather than steering into it. [Goal](#goals) commands are the exception.

## Queue messages offline on mobile

Mobile keeps local copies of draft attachments so you can preview them and queue messages offline. Uploads resume on reconnect, and drafts/queued messages survive app restarts and T3 Connect sign-out (restored when signing back into the same account).

## Custom models and defaults

- **New thread model**: The shared starred model and thinking budget in **Settings** take precedence over project and environment defaults. Otherwise, new threads use the project's default model, or the environment's if the project has none or its provider is turned off (set either in **Settings → Threads** on web or desktop). With no default set, web and desktop reuse the current thread's model or your last pick, and mobile reuses the last model you picked for a new thread; an explicit choice in a draft stays selected. If there is nothing to reuse, T3 Code chooses a model automatically.
- **Remembered options**: T3 Code remembers the options you last used with a model. Leaving reasoning level or service tier unset uses the provider's default.
- **Custom models**: Add unlisted models under **Models** on a provider's page in **Settings → Providers** (not supported for Antigravity, which uses its account catalog).
- **Rename a built-in model across all clients**: Add an entry in the server's `userdata/settings.json`:

```json
{
  "providerInstances": {
    "codex": {
      "driver": "codex",
      "config": { "customModels": [{ "slug": "gpt-5.5", "name": "Team GPT" }] }
    }
  }
}
```

## Access modes

Changing access in the composer saves a setting for your next message. Send a
message in that same thread to apply it. Selecting Full access alone, or saying
"you have full access" in an answer to an agent's question, does not change the
running agent's permissions. To resume with new permissions, stop the current
turn, choose the mode, and send a follow-up.

Delegated workers inherit the calling thread's applied mode when they start.
The app reports an error if their provider cannot use that mode.
Changing a parent's mode does not update existing workers. Open the worker's
thread to change its mode and send a follow-up there, or start a new worker after
applying the parent's change. An agent cannot grant a worker broader access than
its own thread has.

Auto uses the provider's automatic approval behavior. For Codex, it keeps the
workspace sandbox, including network restrictions; an operation such as SSH may
need a separate approval. Full access removes that sandbox. Claude uses its own
automatic permission checks in Auto. The same mode name does not promise
identical permissions across providers.

## Quote an assistant response

- **Web and desktop**: Select text in an assistant message, an HTML preview in the chat or an expanded proposed plan and click **Cite** in the toolbar next to the selection. Click the pencil on the chip to add or edit a comment; click the chip to jump back to the source.
- **Mobile**: Long-press an assistant response or proposed plan, select text, and tap **Cite**. In an HTML preview in the chat, select text and tap the **Cite** button that appears. Tap a quote chip to edit its comment, remove it, or jump to the source.

Quoted text and comments count toward the message length limit and are preserved across copy/paste and [stashed prompts](#prompt-stash).

## Recall a sent prompt

On web and desktop, press `ArrowUp` in an empty composer to recall earlier prompts in the thread. Older prompts load as you reach them. Press `ArrowDown` to move forward. Recall restores prompt text along with thread and machine mentions. Editing a recalled prompt turns it into a normal draft.

## Suggested next prompt

After a turn completes, the empty composer shows a predicted next message (tab complete) for providers that support it. It is on by default. Turn it off in **Settings → Threads → Suggest next prompt** (web and desktop). Each environment keeps its own setting.

- Press `Tab` or `Right Arrow` to accept or `Escape` to dismiss. On mobile, type a space in the empty composer to accept.
- Each suggestion uses one cached request against your plan's usage. Predictions never run tools.
- Open threads may need a restart to pick up a change to the setting. Codex needs CLI version 0.165+ (update in **Settings → Providers**).

## Edit an earlier prompt

On web and desktop, select **Edit from here** under a sent message to rewind the conversation to before that message and return it to the composer:

- **Revert and keep changes**: Rewinds the conversation only.
- **Revert files too**: Restores workspace files to the checkpoint before that message (including your own edits). Only available for worktree threads when no other thread or active session shares that directory.

Rewinding removes later messages from the active thread and provider history (requires provider rewind support), but cannot undo external actions or separate provider memory.

## Prompt stash

On web and desktop, press `Cmd+S` (macOS) or `Ctrl+S` (Windows/Linux) to stash the current draft and its attachments (wait for uploads to finish first). Press the same shortcut in an empty composer to restore the stash (or open the stash menu if you have multiple).

- Holds up to 100 prompts in browser storage; stashes are never auto-deleted.
- Stashes with uploaded files must be restored in their original environment. Uploads expire after 24 hours; use **Attach again** or remove expired files before sending.

## Read replies aloud

Choose a speech provider in **Settings → Voice → Read aloud**, then use **Read aloud**
beside a completed assistant reply. Select it again to stop playback. Leaving the
thread stops it; on mobile, screens opened over the thread, such as a file preview, keep it
reading. Code blocks are skipped by default.

The paragraph and the word being read are highlighted, and the thread scrolls along until
you scroll away. ElevenLabs reports when each word is spoken. For Grok TTS, OpenRouter and local
models, the highlighted word is an estimate unless you download **Word timing** (about 200 MB) in
**Settings → Voice → Read aloud**. With it, your environment lines the reply's words up with the
audio, and reading picked up at a word starts right on it rather than at its sentence. Words not
written in the Latin alphabet are still estimated.

While a reply is read, a small player above the composer pauses, stops, and changes the speed,
and brings you back to the word being read after you scroll away. Click or tap any word in the
reply to continue reading from it. You can also select text in a reply and choose **Read from
here**.

System voices run on your device. Grok TTS, OpenRouter, and ElevenLabs send the reply text
through your selected environment and use API billing. They share the API keys saved for dictation. Choose a model and
voice, then use the preview to try it. For OpenRouter, you can choose **Sign in with OpenRouter**
instead of pasting a key: OpenRouter creates a key for your environment after you approve it. If
your environment isn't reachable over HTTPS or on this computer, OpenRouter shows a code to paste
back into T3 Code instead.

**Local model** reads replies on your selected environment, so the text never leaves it.
Download a model once from the same settings page. After a T3 Code update, the first playback
may need an internet connection to update the speech engine. It reuses your downloaded models.
The list starts filtered to your language, so clear the filter to see every model.
Kokoro (about 220 MB) is the default, with natural English voices plus Spanish, French, Hindi,
Italian, and Portuguese. Qwen3-TTS 1.7B (about 2.8 GB) sounds the most natural and reads numbers
and units best in ten languages, but needs a GPU and about 7 GB of memory; Qwen3-TTS 0.6B (about
2 GB) is close behind and lighter. Tiny models such as Kale TTS, Piper, Kitten TTS Mini, and
Pocket TTS stay fast without a GPU, while the largest need a GPU and several gigabytes of memory.
Models with recorded voices imitate speakers from LibriTTS-R audiobook recordings. A few models
are licensed for non-commercial use only, and their descriptions say so. Like dictation models,
they reuse a copy already in the Hugging Face cache, and on web or desktop you can paste the path
of a copy elsewhere and choose **Use existing**. Local models use the GPU through Metal on Apple silicon Macs and Vulkan on Windows
and Linux, and run on macOS, Windows, and Linux with glibc 2.28 or newer.

On mobile, **Background playback** allows speech to continue while the app is in the background.

## Voice input

Dictate into the composer with the microphone button or `mod+shift+d` (web and desktop). Audio stays on-device or goes only to an environment/provider you explicitly choose in **Settings → Voice**. See [Voice input](./voice-input.md) for setup, mobile dictation, and microphone priority.

## Queued messages

Queued messages appear at the end of the thread (web/desktop) or above the composer (mobile). From a queued message you can:

- **Send now** sends the message into the running turn. A slash command moves to the front of the queue and waits for the turn to finish.
- **Edit** opens the queued message and its attachments in the composer. Save to replace it in place or cancel to leave it unchanged. Your previous draft returns when the edit ends.
- **Remove** removes the queued message. On web and desktop, its text and attachments return to the draft.

A server restart or using **Edit from here** on a turn that hit a usage limit pauses queued
messages in order. On web and desktop, stopping a running turn returns queued messages and
attachments to the composer, with overflow held in the queue. You can edit or remove held
messages before resuming.

Choose **Resume** in an empty composer on web or desktop, or **Resume queue** on mobile. If
the provider supports native continuation, **Resume** can continue a stopped or limited run
without a new prompt. If the original request never reached the provider, **Resume** sends it
again. Sending a new message also resumes the queue unless it steers a running turn.

If a restart interrupts `/compact` and [**Continue threads after restarts**](./updating.md#continue-threads-after-restarts) is on, T3 Code retries the compaction. Once it succeeds, messages that were waiting for it send in order. Messages you had already paused stay paused.

## Commands and skills

Type `/` for commands or `$` for skills from the selected environment and provider.

Type `:skill-name` to use the same skill picker as a text expander on web, desktop, or mobile. Choosing a local skill inserts its instructions into your draft, without the YAML metadata. Edit or remove the text before sending; the skill file stays available for reuse. Unreadable or truncated files leave your draft unchanged. Remote-only skills still use `$` invocation.

- Skills also appear in the `/` menu unless you disable **Settings → Chat → Show skills in slash menu** (under Advanced).
- Provider commands must start the message. `/model` and `$` skills work on any line.
- `/fork` opens a new thread with the conversation through the last completed agent reply.
- `/compact` reduces context usage when supported by the provider.
- `/clear` starts a fresh provider session in the same thread (earlier messages and diffs stay visible above a **New session** divider).
- After adding or changing skills, plugins, or MCP servers, run **Restart agent session** from the command palette so your next message picks up the new config.
- Turn on **Settings → Appearance → Thread details → Context window** to view reported context usage. For automatic idle compaction on Claude, see [compact long conversations](./providers-claude.md#compact-long-conversations).

## Goals

With Codex, Claude, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Context in your message

Attached context—files, terminal excerpts, diff/file review comments, preview annotations, pull requests, and threads—appears as inline chips at your cursor. Click a chip to inspect or open its source; copy/paste and [Prompt stash](#prompt-stash) preserve chips across drafts.

A pull request appears as its icon and number. Its color reflects whether it was open, draft,
merged, or closed when it was attached. Select it to inspect the captured title and branches,
then choose **Open pull request** to visit the pull request. On web and desktop, type `#` to browse the newest
pull requests in the current project's repository. Pull requests linked to the thread are included
from any repository and listed first, after any exact number match. Continue typing digits to filter the recent list
by any part of its pull request numbers. A complete number is also resolved directly, even when that
pull request is older than the recent list. Type a single word after `#` to search pull requests in
the repository by text. Choose a result to insert it as a chip.

Another thread can be context too. Type `@` followed by part of its title to pick one from
the same server, or from a machine it links to while the Linked environments beta is on; those
show the machine's name. On web and desktop you can also drag a thread out of the sidebar and
drop it on the composer; a multi-selection drops together. On any client, **Copy thread** copies a
link to the thread that pastes into a composer as its chip. The chip shows the thread's
current title and opens it when selected. Your prompt only carries a reference: the agent reads the thread's
history on demand, so attaching a long thread costs nothing until the agent looks. Attaching a
thread does not change it, and the agent cannot send messages to it unless you ask.

A thread from a linked machine, picked, pasted or dropped, stays a reference that the agent reads
on that machine. A pasted link to a thread on any other machine stays a link. Dropping a thread
from any other environment attaches a saved transcript file. The source
environment must be connected and up to date. The transcript includes the visible history and
saved text context at the time of the drop; later messages and the contents of attached files
are not copied. The agent can read the saved transcript after the source disconnects. Normal
file attachment limits apply.

Type `@` and part of a project name to insert its folder path. Projects on the thread's machine appear with their full paths, even outside the current workspace. This references the project folder without changing the thread's workspace; the agent's file access permissions still apply.

Type `@` and part of a model or provider name, such as `@opus`, to name that model for the
agent, for example when delegating. It does not change the thread's model. Join words with
`:`, `/` or `-`, as in `@opus:opencode`.

On web and desktop, attached images appear as thumbnails above your message. Remove a thumbnail
to detach its image. Files that appear as chips are removed when you delete their last chip.

Copy text that holds chips and paste it into another draft, in the same thread or another one,
and the chips come along with what they point to. Images and files are fetched again from the
environment they came from; while that happens the chip shows a dashed outline, and if it cannot
complete T3 Code tells you and leaves the chip for you to remove or replace. A chip whose
context is no longer available shows the same dashed outline; hover it for what to do.

Copying a message with the copy button, or copying text out of it, gives other apps readable
Markdown with a link in place of each chip. Older messages that were sent before chips still
show their context. Stashing a prompt keeps its chips and what they point to; restoring brings
them back.

On mobile, tap a chip to inspect its content. File references open the current file; attached
files show the copy that was attached to the message.

## Attached files

Select any file chip in a draft or sent message to preview it (syntax-highlighted code/JSON, rendered/raw Markdown/HTML/CSV/TSV, audio playback, and ZIP folder browsing). Select **Load anyway** when a remote attachment exceeds the preview download limit.

When a preview asks for a file password, enter it and select **Unlock**. T3 Code uses the password on your device. Web and desktop can unlock supported PDF, ZIP, Office, and OpenDocument files. The mobile app can unlock ZIP attachments, and Android can unlock PDFs. Ebooks protected by DRM need a compatible reader.

## Images and videos in messages

Select an image or video attachment or link to preview it.

- **Web and desktop**: Right-click media to save it or copy its path/URL.
- **Desktop**: Right-click media or any file link and choose **Copy file** to paste the file itself into Finder, Explorer, or another app. A file on a remote environment is downloaded first. On Linux with Wayland, return to T3 Code if you switched away during the download; the copy finishes then.
- **Mobile**: Long-press a thumbnail and choose **Save or share**.

File links point to the file on the environment's machine, so moving or deleting the original breaks the preview—save a copy if you need to keep it.

## Files outside the workspace

Following an agent's file link to a file outside the workspace opens it read-only. External HTML files cannot load neighboring scripts, styles, or images.

## HTML and PDF files in the file viewer

On web and desktop, HTML and PDF files open rendered (HTML previews are sandboxed from your T3 Code session; line-specific HTML links open source view). On mobile, PDFs open in the native iOS viewer or an installed Android viewer.
