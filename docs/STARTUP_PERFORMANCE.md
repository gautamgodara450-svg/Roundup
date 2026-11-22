# Android opening time

Measure icon-to-first-navigation-frame, not feed/network completion. The Android
launch window remains until NavigationContainer is ready; removing that gate
would only replace the launch screen with a blank canvas, not make Home faster.

The Metro-debug baseline measured on the connected SM-S921E on 2026-11-14 was
6043 ms (cold `am start -W -S`). This is not a production startup measurement.

Startup changes:

- Persist only palette/mode and a remembered-session routing hint in native
  preferences. Restore these synchronously to avoid serial AsyncStorage gates.
- Continue actual session validation and local-storage hydration independently;
  the native hint is not an authentication credential and never grants access.
- Keep non-initial screens lazy and notification setup deferred.
- Use the existing Hermes bytecode/release minification with a local `benchmark`
  build to exclude Metro transport, dev tooling and source compilation.

Build from `android`:

    .\gradlew.bat :app:assembleBenchmark -PreactNativeArchitectures=arm64-v8a --console=plain

This test variant is debug-signed to preserve data when replacing a debug install.
It is not a Play release and has no Fast Refresh. Production signing is unchanged.
To return to Metro, install the normal debug variant again.

After installation, measure without clearing app data:

    powershell -ExecutionPolicy Bypass -File scripts/measure-android-startup.ps1 -Serial RZCY81EWPBM -Runs 3

Run once before recording repeated launches so an upgraded install can migrate
its existing AsyncStorage preferences to the native hint. Record first-install
and subsequent cold launches separately. A warm background return is a different
measurement and should not be substituted for cold-start results.

References: [React Native JS loading](https://reactnative.dev/docs/optimizing-javascript-loading),
[Android startup metrics](https://developer.android.com/topic/performance/issues/launch-time).
