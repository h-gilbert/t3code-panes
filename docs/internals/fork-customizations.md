# Custom behavior to preserve

These requirements describe this fork's intended behavior. Use them when adapting
upstream changes, including changes that apply without textual conflicts. This
is not an exhaustive file list: inspect local history and uncommitted changes
for other customizations before each update.

## Server ownership

Only one server may open a state directory, including during boot-service,
SSH, desktop, and CLI startup races. Acquire ownership before database and
provider initialization. A discovery-file warning is insufficient: the command
model is process-local, so two servers sharing SQLite can show saved threads
while rejecting commands for them. Reconnecting must not silently retire a live
duplicate and switch to a server with stale command state.

## Agent settings changes

Agents may propose server settings changes through T3, but every proposal needs an
explicit approval showing the target environment, reason and exact changes. Keep
this approval in the app, independent of provider approval policies, so full access
cannot skip it. Approval applies only to the requesting run and the specific change.
Declined, cancelled or interrupted requests must not write settings.

## New-thread model

Selecting the shared default in Settings sets one model and thinking budget across connected
environments. It takes precedence over project and environment defaults, including
when reusing an empty draft or switching projects. Explicit model picks in a draft
remain intact. Pane model pickers only select the current thread model; shared default
controls belong in Settings. Clearing the shared default restores project
and environment defaults. Do not reintroduce a favorites list or a hard-coded
new-thread model. The shared Codex fallback model is Sol, and the provider prefers
GPT-6 Sol over Astra and older Sol when available.

New threads use the resolved project and environment access default. Preserve explicit thread access choices. Provider changes and delegated tasks must not silently substitute a lower access mode when the selected mode is unsupported; report the incompatibility instead.

Workspace panes hide the Git toolbar. Switching a draft to another environment
must clear its old branch and worktree context and use that environment's current
checkout. Restored pane drafts with an incomplete worktree selection can send in
the current checkout too. Preserve explicit branch selections, existing worktrees,
and the full chat view's worktree controls.

Empty panes use one project and thread browser, without a duplicate header picker.
Selecting a project shows its open threads and settled history; All threads
spans connected projects and environments. Scheduled threads (started by or
bound to scheduled tasks) appear in a separate Scheduled area across connected
projects and environments, excluded from All threads, project lists, and their
counts. Keep search, project hiding and restoration, and new-thread creation
available. Open threads already visible in a pane—in this window or in any other live window
or popout on this computer—are excluded from the browser and its counts, and
opening such a thread from any entry point focuses the existing window and pane
instead of opening a duplicate. They become available again when that pane or
window closes. Settled history remains available, with pane or other-window
markers for settled threads still visible in a pane. Maximizing a pane stays maximized across empty-pane interactions,
opening threads or drafts, and clearing a pane until the user explicitly restores
the multi-pane view.

## Collaborative browser

- Agent browser automation defaults to background work. Preserve Playwright availability
  and use headless automation for routine checks. Codex and Claude receive this guidance
  even without the T3 MCP attached. Show pages for explicit user requests or necessary
  human interaction. Auto-show defaults off; preserve saved preferences and explicit
  `open`/`show` overrides.
- Visible agent-opened previews start at a fixed 320 × 200 in the owning pane's top-right
  corner. They cannot be dragged or resized. Their only toolbar actions are open
  a floating window above the panes, fullscreen, and close.
- Only the explicit floating window can be dragged and resized across pane boundaries.
  It can return to the compact preview. Fullscreen restores the previous mode.
  Keep floating resize targets at the outer edge of the native guest rectangle; neither
  mode has a resize footer. Scale the page into the compact preview; floating and fullscreen
  views fill the content area without letterboxing. Hide the device toolbar in these views.
- Coalesce drag movement to display frames. Do not read layout or rerun the window
  clamping effect for every pointer event.
- Browser chrome interaction must not select its owning pane through React portal events.
- Agent clicks, typing, key presses, scrolling, and navigation must leave the user's
  composer focus and text intact, including when the browser belongs to the same
  pane. Preserve intentional human focus when the user clicks into the browser.
- The preview header stays reachable. Its close button immediately ends the browser session.
  Agent `preview_close` also ends the shared session across connected clients.
- Preview sessions keep Electron's native identity, apart from upstream's Teams-only header
  rewrite. Do not make them present as Chrome: Google's sign-in rejects Electron's Chromium
  claiming to be Chrome ("This browser or app may not be secure"), and Turnstile fails a
  rewritten User-Agent unless every frame and worker matches.
- A desktop selected as another environment's browser host renders that environment's
  tabs and routes their events by environment id, including the `shown` reports the
  server uses to reclaim idle agent tabs (`apps/server/src/preview/DesktopBrowserChannel.ts`,
  `apps/desktop/src/preview/DesktopBrowserHost.ts`). A window showing a tab hosted
  elsewhere never reports it shown.
- Localhost URLs on remote environments resolve to that environment's private
  host, preserving port, path, query, and fragment. Local environments remain
  local. Unsupported public relay port routing must report an error.
- Agent HTML file uploads and browser downloads must not open native file dialogs.
  From an agent's latest action until a person next uses the tab, HTML file pickers wait for
  `preview_upload` and downloads wait for
  `preview_download` (`apps/desktop/src/preview/FileTransfer.ts`). Pickers a person opens
  still get an Open dialog, and their downloads still ask where to save. Files cross
  machines over HTTP, never the WebSocket. Shared browser hosts use a private
  HTTP transfer bound to their authenticated connection; never expose a public
  CDP endpoint or assume the two hosts share a disk.
- `window.open` popups from desktop-hosted server tabs (OAuth sign-in) must become
  their own session with `openerTabId`, not a native window. The desktop keeps the
  popup's own `webContents` in a hidden window so `window.opener` and `postMessage`
  survive, and offers it to the server (`DesktopBrowserHost.offerPopup`). Clients
  stream it (`desktopPopup`) rather than mounting a webview. A self-closed popup ends
  its session; closing the session closes the window.
- Keep persistent browser sessions, named profiles, ephemeral sessions, and
  keychain-backed saved logins with the existing autofill/script isolation.
  An explicitly selected shared desktop host uses that host environment's existing
  profile partitions. Disconnection must fail rather than launch headless with
  different logins. The host lease lives in the desktop renderer, so a hidden window
  must keep its connections: keep Chromium's `IntensiveWakeUpThrottling` disabled
  (`apps/desktop/src/app/DesktopPreReadyPlatform.ts`), or the heartbeat drops it
  each minute. Bulk remote browser CDP frames and command payloads cross directly
  between Electron's main process and the remote server's private HTTP endpoints
  (`apps/desktop/src/preview/RemoteBrowserTransfer.ts`) instead of bouncing through
  renderer IPC. Only the single browser-hosting renderer mounts `RemoteBrowserHosts`
  (`apps/web/src/browser/RemoteBrowserHosts.tsx`), and followed threads release when
  their preview tabs close. Persistent preview partitions cap Chromium HTTP/code disk
  caches without clearing cookies, logins, or site storage.
  Browser proxy settings apply only to preview sessions, with no direct fallback,
  including for localhost destinations.
- Keep explicit viewport controls and native guest layering, hidden-preview
  performance protections, host recovery, and navigation focus protection.
  Hidden desktop guests must temporarily composite behind the app when a server
  requests capture, then release that activity when the turn ends. Merely disabling
  throttling or leaving an offscreen guest visible does not produce capture frames.
  Preserve local paste and context-menu work when integrating desktop changes.
- Every workspace window can host the browser. A webview tag cannot move between
  windows, so each tab belongs to one window in the desktop process. Other windows
  show no guest for it. Showing the tab in the focused window claims it, which reloads
  the page there; a recording tab stays put. Agent requests for a tab another window
  owns are relayed to that window. Do not reintroduce a single "main window" that
  rejects guests from other windows; that left previews stuck reconnecting.
- On macOS, server tabs (the ones viewers stream) belong to a hidden capture host instead:
  a transparent, unfocusable window parked left of every display and resized to the largest
  viewer (`apps/desktop/src/window/DesktopBrowserCaptureHost.ts`). Chromium rasterizes a
  guest shrunk to fit a smaller window at the shrunk scale, so streaming from the app window
  blurred full-screen viewers. App windows get `?browserCapture=delegated` and stream those
  tabs like a remote client (`rendersServerTabNatively`); the host gets
  `?browserCapture=host`, uses a minimal bootstrap (`startBrowserCaptureHostServices` without
  the router or app-wide coordinators), is created lazily only when this desktop hosts server
  tabs or remote browser environments, and closes after idle when unused. When its renderer
  dies the host is destroyed and recreated; a window kept open with a dead renderer left
  every `preview_open` reporting the browser host offline.

Simulator and emulator previews open inset inside their owning thread, including embedded panes.
The inset stays in the pane's top-right corner and resizes from its left and bottom edges.
Dragging and saved window position apply to floating previews.
Physical devices stay hidden; their automation sessions and screenshots remain available.
Agents can reveal the same running device again or change its presentation without
rebooting it. Keep reveal requests distinct from device ownership: hiding a preview
must leave the device and agent session running. Fullscreen restores the previous view.
The fork disables the tool sidebar. Targeted device/browser tabs restore inset,
including legacy panel requests; other thread tools use a centered overlay.

The opening default lives in `apps/web/src/previewMiniPlayerStore.ts`, the header
and fullscreen presentation in `components/preview/ThreadPreviewMiniPlayer.tsx`
under that same `src` directory, and routing in `browser/browserTargetResolver.ts`.
Desktop session and login behavior lives in `apps/desktop/src/preview/`, including
tab ownership in `Manager.ts`; the cross-window request relay is
`components/preview/previewAutomationRelay.ts`.

Run the affected tests, starting with `previewMiniPlayerStore.test.ts`,
`ThreadPreviewMiniPlayer.test.ts`, `browserTargetResolver.test.ts`, and
`hostedBrowserWebviewStyle.test.ts` in `apps/web/src`. Tests must protect these
requirements; changing assertions to accept a regression is not a resolution.

## Mobile thread order

The mobile home list and iPad sidebar sort active threads by the latest user
prompt or turn completion. Intermediate tool activity, streaming messages, and
metadata updates must not reorder rows or reset their relative age labels.
Explicitly un-settling a thread still brings it to the top. Preserve pinned ordering and the separate snoozed and settled
sections. Explicit manual active ordering takes precedence over the default activity order.
This differs from the web and desktop creation-based default order. Keep the
private iOS source in sync when changing this behavior.

Mobile thread rows also do not use upstream's "needs attention vs. read" title
dimming: only busy rows (`preparing`, `working`, `waiting`, when unselected) recede
to `0.55` opacity with regular-weight titles (`shouldFadeThreadRow`), while
finished `ready` threads stay at full foreground contrast and medium weight
whether read or unread (settled/snoozed slim rows stay muted). Keep both
`apps/mobile` and `apps/mobile-nitro`—and the private iOS source—in sync.

## Conversation layout

The composer occupies layout space below the timeline after the first message.
Only the empty-draft hero overlays the view. Keep the latest streamed content
visible without covering it, and stop following when the user navigates history.
Changed-file cards stay out of assistant messages; file changes remain available
through the diff panel.

In web and desktop, dropping, pasting, or choosing image attachments shows their
previews without inserting inline image chips into the prompt, even when it
already contains text. Preserve this when integrating upstream composer changes.

The web and desktop composer hides the resting voice dictation button (keeping the single circular
send button instead of a joined mic+send pill). When a subagent or background work is running while
the parent thread waits, preserve the active header running pill, the active status bar above the
composer (`ThreadNow` with live spinner and separated actions), and the unclipped warning ring/dot
on the send button (`ComposerPrimaryActions`).

## Other custom behavior

- Many panes share one window, so per-pane costs multiply. Keep looping indicators on the shared
  timer in `visibleAnimation.ts` instead of running CSS animations, docked composers without a
  backdrop blur, and focus or drag changes from re-rendering unaffected panes. The closed sidebar
  skips its rows but stays mounted, because it owns the thread shortcuts.
- Preserve pane workspaces, independent window restoration, pane drag-to-swap and drag-out tear-off
  into new workspace windows (without spawning auxiliary windows during drag so macOS fullscreen
  spaces stay intact, and with draft handoff), thread settlement, and multi-environment selection
  described in `docs/user/project-workspaces.md`.
  Web/desktop thread routes must land in panes. Subagents navigate within the originating pane
  with Back history; project lists exclude them and show running descendant counts on parents.
  A single running agent opens directly; multiple agents open a menu of their threads.
  Pane headers omit thread details, terminal and right-panel toggles, and never show the old
  details popover. Message markers fit the pane height with space at both ends and scroll
  independently when they overflow, without scrolling the conversation.
  Navigation and settings overlay the mounted panes instead of replacing the workspace.
  Settings use upstream's section routes and modal sidebar, with the fork's custom controls.
  Opening or dismissing Settings must retain pane drafts and scroll positions.
- In compact web and desktop composers, offer the planning shortcut when the selected provider
  advertises `/plan` for the workspace. Insert it as a provider command so the user can edit the
  request before sending and the provider controls its planning semantics.
- Preserve retained terminal sessions and reconnect behavior: the environment server owns PTYs,
  session lifetime and retained output (`apps/server/src/terminal/Manager.ts`), so clients can
  reconnect to or share a running session.
- Preserve the separate private iOS branch and its normal push notifications for approval, input,
  and failure only. Completion alerts stay off, including for turns submitted from iOS, with no
  Live Activities or Dynamic Island integration. Follow
  `docs/operations/local-ios-updates.md` and its existing policy checks. Send the private
  `ios` origin only when the destination advertises `iosTurnOrigin`; older servers reject
  that value, so use `mobile` there.
- On compact iOS (iPhone, without split-view columns), switching back to the Chats (`threads`) tab
  from Usage or another tab must land on the threads list (`Home`) rather than auto-reopening the
  last viewed thread from the current launch (`workspace-tab-navigation.ts`). Keep split-view column
  reopening on iPad intact.
- Secret requests can save a reusable login or token to the environment's credential
  vault, shared through the browser host. Saved values keep their exact bytes; never trim
  them. Upstream's secret-provider references answer one-off secrets only, so credential
  cards on web and mobile always take a typed value.
- A watched pull request that merges wakes the watching thread once ("merged, stopped
  watching"), the same way a closed one does. Upstream ends the watch silently, assuming
  the agent merged it, but here merges land through an outside merge gate and the agent
  has cleanup left to do. Settled threads and subagents still end quietly. See `merged` in
  `apps/server/src/orchestration-v2/PullRequestWatchReactor.ts` and its test in
  `runtimeLayer.test.ts`.
- Antigravity (`agy`) silently drops the largest eager MCP tools when the combined `tools/list`
  schema payload exceeds ~59 KB raw JSON (previously misdiagnosed as a ~2 KiB per-tool cap,
  which left `request_secret`, `preview_act`, `html_render`, `device_open`, and
  `t3_project_update` dropped). Keep both upstream's `deferMcpTools: "proxy"` (`t3-tool-exposure`
  header + `T3_ACP_MCP_TOOL_EXPOSURE=deferred-proxy` stdio env) and `compactToolSchemas: true`
  (`t3-tool-schema-budget: compact` header + `T3_ACP_MCP_TOOL_SCHEMA_BUDGET=compact` stdio env) on
  `AntigravityAdapterV2` and Antigravity ACP registry entries, and keep `advertisedJsonSchema.ts`
  flattening annotation-only `allOf` wrappers and compacting `tools/list` under both the
  per-tool and aggregate Antigravity byte ceilings while preserving full server-side decode
  validation.
- **Temporary bandaid (drop once upstream fixes `pingdotgg/t3code#41467` / merges `#57863`):**
  `antigravityToolOutlivesPrompt` (`apps/server/src/provider/acp/AntigravityProtocol.ts`) returns
  `false` for Antigravity native `schedule` calls with `IsDaemon: true`, and `postSettleCommandHold.isTimer`
  (`packages/provider-acp/src/server/adapter.ts`, `apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.ts`)
  carries upstream PR `#57863`'s open-prompt schedule detachment so standing crons and timers do not
  pin the active run in `running` forever and starve queued runs. Replace and remove this bandaid
  (and its test cases in `AntigravityProtocol.test.ts` / `AntigravityAdapter.test.ts`) as soon as
  upstream lands its proper schedule-detachment fix covering both open-prompt and settled `IsDaemon` schedules.
- Updating source does not authorize replacing or restarting the installed app.
  Follow `docs/operations/fork-releases.md` for an authorized release and
  `docs/operations/local-desktop-promotion.md` for a requested one-off local install.

Queued web and desktop follow-ups wait for the next completed tool call or the end
of the turn, including when the thread is offscreen. Deliver at most one per tool
boundary, and hold delivery during pending approval or input. The server owns the
durable queue; Stop returns messages, attachments and context to the composer,
keeping attachment overflow held. Queue edits retain the original model selection.

## Collaborator profiles

- A host server can manage isolated child T3 Code environments ("Profiles") under
  `Settings → Profiles` (`apps/server/src/profiles/`, `apps/web/src/components/settings/ProfilesSettings.tsx`),
  including adopting an existing state directory (such as `~/.t3-traind-emile`) without deleting
  its data. Child profiles run the host's own bundled `t3 serve` binary and stop/restart with the
  host so updates stay in sync.
- Each child profile receives a generated `<stateDir>/profile-policy.json` (loaded by
  `ManagedPolicy` only when no system MDM policy applies) and `<stateDir>/profile-projects.json`
  (reconciled on startup by `ProfileProjectsSync`), enforcing locked project lists
  (`limits.projectsLocked`), disallowed nested profiles (`limits.profiles: false`), provider
  allow-lists, runtime mode ceilings, and cross-provider `profileInstructions` delivered via
  `buildRuntimeInstructions` / `CodexDeveloperInstructions`.
- Child profiles support direct per-profile username/password login (`PasswordAuthStore` +
  `POST /api/auth/password-login`, advertised as `"password-login"` in `bootstrapMethods`)
  alongside pairing links and optional T3 Connect linking.
- When `browserHostPartitionIsolation` is `"environment"`, the desktop browser host
  (`HostedBrowserWebview`, `ManagedProfileBrowserHosts`, and `LinkedCredentialVault`) isolates the
  profile's Electron partition, cookies, and saved logins strictly to the profile's own
  `environmentId` rather than sharing the host desktop's partition or vault, keeping profile tabs
  inside the hidden `DesktopBrowserCaptureHost`. When the admin also connects a profile into their
  own workspace (via `Settings → Profiles`), `ManagedProfileBrowserHosts` yields its host lease to
  `RemoteBrowserHosts` so there are never competing `previewDesktopHostConnect` leases.
- Connected collaborator profiles appear in a dedicated **Profiles** section in `EmptyWorkspacePane`
  (one row per collaborator) rather than mixing their threads or profile-only projects into the
  admin's `All threads`, `Scheduled`, `No project`, or `Projects` lists.
- Agents with full access can also inspect and manage collaborator profiles from chat via
  `t3_profiles_list`, `t3_profile_manage`, and `t3_profile_configure`
  (`apps/server/src/mcp/toolkits/profiles/`), including across linked environments via
  `environmentId` and using `request_secret` (`passwordSecretRef`) for password logins.

## SSH-to-LAN route auto-upgrade

- Servers advertise `proofKeyPairing: true` and accept `proofKeyThumbprint` on
  `POST /api/auth/pairing-token` (`apps/server/src/auth/http.ts`) so non-DPoP sessions such as SSH
  can mint one-time pairing codes bound to the client's ES256 DPoP key.
- When connected over an `SshConnectionTarget`, `watchSshLanUpgrades`
  (`packages/client-runtime/src/connection/layer.ts`) probes reported `lan` `directEndpoints`
  (when the client allows plain HTTP and the user did not explicitly remove that origin), mints a
  DPoP-key-bound code over SSH only after the LAN address answers with the matching
  `environmentId`, redeems it directly for a renewable DPoP session, and registers the LAN route
  ahead of SSH so traffic (including `/api/preview-stream`) stays on the local network at home and
  falls back to SSH when away.

## Browser automation input

- Text for a field inside a child frame is edited in that frame's DOM, because native keys can time
  out in a desktop guest's cross-site frame. A target can be a paragraph inside a rich text editor:
  focus goes to its editing host and the caret to the paragraph.
- Preview shortcuts stay out of the host window, except `mod+,`, which opens Settings from a focused
  preview as it does upstream.

## Physical iOS device handoff

- Closing a physical iOS session without `shutdown` (including `device_close(shutdown: false)`,
  idle claim release, and thread teardown) passes `--keep-app` / `{ keepApp: true }` to
  `agent-device` (`DeviceService.ts`, `AgentDeviceTarget.ts`), stopping the XCTest runner so
  "Automation Running" clears while leaving the foreground app alive on its current screen.
- `DeviceToolchain.ts` and `sshDevice.raw.cjs` (`deviceToolMaintenance.raw.cjs`) patch
  `agent-device@0.22.0` idempotently to support `--keep-app` / `keepApp` on `close`, falling back
  to plain `close` if an unpatched remote daemon rejects the flag.
