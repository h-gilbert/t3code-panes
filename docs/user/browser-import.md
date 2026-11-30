# Import browser sessions

Import cookies from another browser into the desktop app's [preview browser](./browser.md) so you can reuse existing signed-in sessions.

## Import a profile

1. Close the source browser.
2. Open **Settings → Browser → Browser profiles → Add profile** and choose a browser under **Import from**.
3. Allow any OS keyring unlock prompt.

T3 Code copies the cookies once. Later sign-ins stay separate, and some sites may ask you to sign in again.

## Platform notes

- **macOS (Safari)**: Requires temporary **Full Disk Access** (grant in System Settings, quit/reopen T3 Code if macOS requires it, then reopen the import wizard). You can revoke Full Disk Access afterward.
- **Windows**: Supports Firefox, Zen, and Helium profiles using standard encryption. Other Chromium browsers use app-bound encryption and cannot be imported.
- Partitioned cookies are skipped on all platforms. Administrators can disable cookie import via [managed policy](./managed-policy.md#other-capabilities).

## Existing browser sessions and saved logins

Your existing browser cookies and saved logins remain available after upgrading. Named sessions and
new browser profiles keep separate logins, even when their names match. A temporary legacy session
can still use your saved shared login to sign in.

Clearing cookies or cache from a tab affects that tab's profile. Removing a browser profile also
removes the passwords saved for that profile; saved logins in other profiles remain available.
