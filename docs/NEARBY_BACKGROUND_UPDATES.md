# Nearby background updates (notification-free mode)

- People uses a 100 m server-side distance filter. Foreground refresh remains fast.
- Android uses a bounded `JobScheduler` job, not a foreground location service.
  The requested period is 15 minutes, not a guaranteed delivery interval. Doze,
  battery restrictions, connectivity and location availability may delay or skip it.
- A fresh precise fix is required (accuracy at most 50 m, sample age at most 90 s).
  There is no persisted coordinate/upload queue and no hardcoded backend credential.
- Job execution uses the existing authenticated Headless JS action. It verifies
  owner/session, account generation and server-side Show before writing presence.
- Show offers a separate disclosure/opt-in. Android 11+ requires the user to select
  **Allow all the time** in system location permissions. Foreground location is
  requested separately. Automatic app resume never opens a permission dialog.
- Hide/logout invalidates sessions and cancels scheduled work. Permission revocation
  prevents delivery. Jobs do not persist over reboot; opening the app restores only
  previously consented work. Force-stop is not bypassed.
- No ongoing notification is created. OS privacy indicators/reminders are still
  controlled by the OS and must not be hidden or described as impossible.
- iOS uses its existing Always-authorized significant-change location watch with
  throttled delivery. This is movement-driven and is not exact 100 m boundary
  tracking. Termination/relaunch behavior has not been verified on iOS.
- Last-known People retains the existing 24-hour safety window and timestamp.
  Fresh out-of-range fixes and Hide remove eligibility; lack of updates is not
  proof a person is still physically nearby.

## Verification still required

Native build intentionally deferred at the user's request. Existing installed
binaries without `startPeriodic` keep foreground-only behavior; they must never
fall back to starting the old notification service.

After the next Android build: opt in with a disposable test account, grant system
background permission, background/lock the phone and verify job delivery, no ongoing
service notification, Hide/logout cancellation and permission revocation. Inspect
job state with `adb shell dumpsys jobscheduler` (Roundup job ID `17022`). A forced
test run (`adb shell cmd jobscheduler run -f com.roundup.app 17022`) verifies wiring,
not real OS scheduling latency or production delivery guarantees.
