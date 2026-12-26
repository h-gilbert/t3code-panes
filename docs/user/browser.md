# Built-in browser

Choose **Browser** from the thread tools menu or open a link in the built-in browser. On web and
desktop, the browser opens as a fixed 320 × 200 preview at the top right of the thread pane.
Use the header to float it, enter full screen, or close the browser.
Drag or resize the floating window to see more of the page. Leaving full screen restores the previous
view. Choose **Return to small preview** to move the floating window back into the pane.

Web and mobile stream the page from the browser host. In the desktop app, tabs you open for a remote
environment can also load locally through the preview tunnel. See [Browser on a remote environment](./remote-access.md#browser-on-a-remote-environment).

- **Passkeys**: Streamed tabs can't use passkeys from the device you're viewing on. If nothing answers a passkey sign-in or registration you start, it fails after about 30 seconds. Use another sign-in method or your own browser.
- **Find on page**: Press `mod+f` inside a desktop browser tab (or use its **⋮** menu if the page intercepts `mod+f`).
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).
- **From the terminal**: On Linux hosts, pages that commands in a thread's terminal open, like sign-in links, can open as tabs here. On the desktop app this follows **Open links in** ([details](./terminal.md#links-that-open-a-browser)).

## Profiles, viewports, and settings

Configure defaults in **Settings → Browser**:

- **Browser profiles**: Maintain separate cookie/storage profiles and set a **Default browser profile**. Desktop users can copy signed-in cookies from Chrome, Safari, Firefox, Zen, or Helium ([Import browser sessions](./browser-import.md)).
- **Viewport, zoom & appearance**: Set **Default browser viewport** (fill, freeform, or phone/tablet presets with portrait/landscape rotation), **Default browser zoom**, and **Default browser appearance** (system/light/dark).
- **Links & search**: Configure **Open links in** and **Search engine**.

## Pick elements, annotate, and record

- **Element picker & annotations**: Pick elements or annotate regions on the page to attach them directly into the composer as inline context chips.
- **Screen recordings**: Record browser interactions directly from the tab toolbar. Configure **Browser recording frame rate**, **Show key presses in recordings**, and **Show mouse presses in recordings** in **Settings → Browser**.

## Agent browser access

Agents can open tabs, navigate, click, type, inspect accessibility snapshots, and take screenshots using T3 Code's `preview_*` tools.

- Toggle **Settings → Browser → Agent browser access** (per environment or project override; takes effect when the next agent session starts). When it is off, T3 Code also stops turning on [Claude in Chrome](./providers-claude.md#claude-in-chrome) automatically. Your own Claude in Chrome settings, such as `--chrome`, still apply.
- **Auto-show floating preview** is off by default, so agent browser work stays in the background.
  Enable it in **Settings → Browser** to show agent-opened previews in the pane. You can also ask an
  agent to show a particular tab or keep it hidden.
- **Take control**: Click **Take control** before interacting with an agent's tab, and release control when you want the agent to resume.

## Editing

In the desktop app's browser, click a text field and use **Command-V** on macOS
or **Ctrl-V** on Windows and Linux to paste. This works in the inset browser
and the floating browser.

Right-click inside the page for **Undo**, **Redo**, **Cut**, **Copy**, **Paste**,
and **Select All**. Unavailable actions are disabled according to the field and
selection, including restrictions on copying password fields.

## Uploads and downloads

Ask your agent to upload a file from its machine to a page in the desktop
browser, or to download a file from that page. The agent handles the transfer
without opening an Open or Save dialog, including when it runs on a remote
machine. Uploads support files up to 1 GiB each, with up to 10 files per upload.
Downloads can be up to 50 MiB each.

Your own uploads and downloads still use the usual dialogs. Using the tab
returns control to you. Uploads work with standard file inputs; pages using
the File System Access API picker are not supported yet.

## Share a desktop's browser

On the desktop that holds your logins, connect to the remote environment, then
select that environment in **Settings → Integrations → Browser host** and choose
this desktop. Agents in that environment use the desktop's browser profiles,
including their existing logins. Keep the desktop app open and connected; it can
be minimized or hidden, but the computer must stay awake.
Close existing tabs before changing hosts. If the selected host disconnects,
browser operations fail until it reconnects; they do not switch to another profile.

## Route browser traffic through a proxy

Set **Settings → Integrations → Browser proxy** on the host desktop to a proxy
URL, such as `socks5://127.0.0.1:1080`. Open a new tab to apply it to browser
sessions. Other apps and T3's server connections keep their normal routes.
An unavailable proxy makes pages fail instead of falling back to a direct
connection. Clear the setting and open a new tab to restore system networking.

The proxy also handles localhost addresses. Through a remote SOCKS proxy,
`localhost` refers to the proxy machine. To open a development server on your
Mac, use its reachable network address instead.
