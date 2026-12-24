# Devices

The Device panel shows simulators, emulators, and connected physical phones or
tablets next to a thread, so you can watch an agent verify mobile work and tap the device
yourself. Agents get the same device through `device_*` tools and the
`agent-device` command line, which T3 Code sets up for them.

## Open a device

Choose **Device** from a project thread’s tools menu. Device discovery opens in an overlay. On first use,
the panel walks through three steps: starting the device hub, checking iOS and
Android support, and choosing whether agents may control devices. Opening the
panel alone does not download or start anything. If the hub is already
installed, the setup screen says so and reuses it.

Choose a running device to watch it, or choose **Start** next to a stopped
device to boot it. The panel shows when you or an agent starts a device.
Simulators and emulators open as inset previews over their thread. You can float a preview over
the workspace or expand it to full screen. Leaving full screen restores the previous view. Closing
a preview hides it while the device keeps running. Physical devices open hidden by default.

This fork does not open a tool sidebar. Files, diffs, terminals and device discovery
use an overlay, leaving the chat layout unchanged. Existing device tabs reopen inset.

Agents can change the view by calling `device_open` again with `presentation` set
to `inset`, `floating`, `fullscreen`, or `hidden`. The older `panel` value opens inset too. This keeps the same running
device and its app state. `device_close` removes the device from the thread;
`shutdown: true` also powers it off.

Turn off **Use devices** in **Settings → Devices** to stop the
helper processes; simulators and emulators keep running until you power them
off.

You can also keep Apple's Simulator app open while T3 streams the same running
simulator. Opening the device in T3 does not take over its native window.

Add another device from the thread tools menu. Use the live preview for clicks, drags, and typing.
The toolbar provides device controls such as Home, rotate, and power off. Open **Tools** to inspect
the foreground app, adjust appearance or text size, and use the diagnostic controls supported by
the device.

## Host prerequisites

Devices run on the environment's server machine (or an SSH/Simlock device host):

- **iOS Simulators**: macOS with Xcode.
- **Android Emulators**: Android SDK Platform-Tools, Android Emulator, Command-line Tools (latest), an AVD created in Android Studio, and `ffmpeg` with `libx264` on `PATH` (or `SERVE_EMU_FFMPEG`). Set `ANDROID_HOME` for custom SDK paths.
- **Physical Android devices**: SDK Platform-Tools only (no `ffmpeg`). Enable **USB debugging** (and **USB debugging (Security settings)** on Xiaomi devices), or pair wirelessly via `adb pair <addr>:<pairing-port>` then `adb connect <addr>:<port>`.

Restart the environment server after installing SDK tools or changing `PATH` / `SERVE_EMU_FFMPEG`.

On macOS and Windows, T3 Code requests the host GPU for smoother Android emulator graphics. If the emulator fails to start or shows a black screen, set `EXPO_DEVICE_HUB_EMULATOR_EXTRA_ARGS="-gpu auto"` on the host to restore automatic selection. Restart the environment server (for SSH devices, turn device support off and on), then power off and restart any running emulator.

## Agents and devices

Enable **Settings → Devices → Agents can use devices** so agents can drive devices through `agent-device` (restart existing agent sessions after enabling). First iOS tap builds a small test runner once per server (~2 minutes).

On mobile, tap the device button above the composer to watch and interact. On iOS layouts with an
inspector, maximize the viewer to fill the screen and close it to return to the inspector. If the
thread has several devices open, choose one in the viewer. The iOS thread header also opens an
attached Simulator in a full-screen viewer. Closing the viewer leaves the device available to the
agent. Device activity appears in the thread timeline.

## Remote connections

Device video streams through the environment server (works over LAN, Tailscale, and T3 Connect). Live video requires HTTPS or `localhost`—plain HTTP remote origins fall back to still images on iOS and disable video on Android (except Expo Simulators).

## SSH device hosts

Use simulators/emulators on another macOS or Linux machine (e.g., a Mac build host from Linux/Windows):

1. Open **Settings → Devices → Add source → Machine over SSH** and enter an SSH alias or `user@host` (uses the environment server's SSH config/keys; no password prompts).
2. Run **Test connection** to verify SSH, Node.js 22.12+, npm, and SDK tools (Android on SSH hosts requires full SDK tools + `ffmpeg` for emulators).
3. First listing installs pinned device helpers on the SSH host.

> Note: Remote simulators cannot reach `localhost` dev servers (like Metro) on your main host without port forwarding or a reachable network address.

## Simlock hosts

Connect to a [Simlock](https://incubator.callstack.com/simlock/) device pool (requires Simlock 0.9.0 or later with `capabilities.stream.enabled` and `capabilities.input.enabled`):

1. Enable **Settings → Devices → Use devices**.
2. Choose **Add source → Simlock pool** with an agent token (`simlock --gateway token create --role agent`) and an HTTPS gateway URL, such as one from Tailscale Serve (give each T3 server its own token; treat it like worker shell access). Agents' `agent-device` commands refuse to send the token over plain HTTP to another machine.
3. Closing a device with **Return device to the pool** releases the lease; simulators and emulators are wiped. Toolbar tools/rotation/screenshots are unavailable in the UI (agents can still invoke them via `device_open`).

### Enrolled phones and tablets

The enrolled phones and tablets that are ready on a connected, undrained worker appear in the list next to its simulators and emulators, marked **Physical**, one entry per model and OS version. Worker setup is covered in Simlock's [Use a real phone](https://incubator.callstack.com/simlock/docs/using-devices/agent-device#use-a-real-phone).

- A phone is not wiped when its lease ends. Simlock removes apps that weren't on the phone when it was enrolled, except App Store and TestFlight apps on an iPhone; settings, files, accounts, keychain items, and the data of every other app stay for whoever leases it next.
- A leased phone has no stop button in the device list. Open it and choose **Return device to the pool**.
- An iPhone's screen needs iOS 27 or later and a worker on Xcode 27 or later, and it takes no clicks or typing from the panel. Agents can still drive it.

## Device tool updates

The connected T3 server manages the device hub and agent tools on its own machine and configured SSH hosts. Required versions install automatically the next time those tools are used. In Settings → Devices, select a version and choose **Check versions** to read installed versions without installing tools or starting devices.

To receive newer tool versions on a remote environment, update that environment's T3 server. Updating only the browser or mobile app does not update the remote server. An offline host keeps its installed files, but an update needs network access before device support can start; T3 does not fall back to an older version. Reconnect the host and use Retry if installation fails. Existing device and agent-access settings are preserved.

## Physical phones and tablets

Connect an Android phone or tablet over USB with USB debugging enabled, or use an
already-paired wireless connection. Physical Android devices need Platform-Tools
with ADB; an emulator and AVD manager are not required. Paired iPhones and iPads
are discovered through Xcode on their Mac host. Select the host where the device
is connected, including a configured remote host.

Agents can install development apps and automation helpers, inspect screens, tap,
and type as part of a requested test. Physical iOS control needs Developer Mode,
trust, and a signed XCTest runner. An on-device prompt may need your attention.
When live video is unavailable, agents continue using screenshots. Physical iOS devices use
a screenshot view with a refresh button. Physical Android devices also fall back
to screenshots when live video fails.

A physical device belongs to one thread while it is open. Close its device tab
when another thread needs it. Closing the tab leaves the device powered on.
