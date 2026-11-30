# Mobile notifications

T3 Code sends push alerts for approvals, requests for input, and failures. Completion
alerts are off, including for turns submitted from your phone.

## Self-hosted iPhone app

A self-hosted iPhone app can receive push alerts directly from a paired environment.
Allow notifications in iOS Settings, then open the app and connect to the environment
to register the phone. See [Self-hosted mobile](./self-hosted-mobile.md) for server setup.

## T3 Connect

Sign in to the same T3 Connect account on your phone and host. Enable **Publish agent activity**
in **Settings → Sharing & access** on the host and **Device Notifications** in
**Settings → Notifications** on mobile.

On Android, notifications require Android 7.0 or newer and Google Play services. Manage app
permissions and the **Agent alerts** channel in Android Settings. If you force-stop
T3 Code, open it again to resume delivery.

## When alerts arrive

Alerts stay quiet while the mobile app is in the foreground. Viewing a thread on
another device does not silence your phone's alerts.
