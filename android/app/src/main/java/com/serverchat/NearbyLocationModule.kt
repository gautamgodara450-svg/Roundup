package com.roundup.app

import android.content.Intent
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState

/** No credentials or public coordinates are stored in the native service. */
class NearbyLocationModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "RoundupNearbyLocation"

  @ReactMethod
  fun start(ownerId: String, sessionId: String, promise: Promise) {
    // Compatibility for older JS bundles: never restart the legacy FGS.
    startPeriodic(ownerId, sessionId, promise)
  }

  @ReactMethod
  fun isSessionActive(ownerId: String, sessionId: String, promise: Promise) {
    promise.resolve(NearbyLocationJobService.hasPermission(context) && NearbyLocationJobService.isActive(context, ownerId, sessionId))
  }

  @ReactMethod
  fun startPeriodic(ownerId: String, sessionId: String, promise: Promise) {
    if (context.lifecycleState != LifecycleState.RESUMED || ownerId.isBlank() || sessionId.isBlank()) {
      promise.resolve(false)
      return
    }
    try {
      NearbyLocationService.clearSession(context)
      context.stopService(Intent(context, NearbyLocationService::class.java))
      promise.resolve(NearbyLocationJobService.schedule(context, ownerId, sessionId))
    } catch (error: Exception) {
      NearbyLocationJobService.cancel(context)
      promise.reject("NEARBY_SCHEDULE_FAILED", "Background nearby updates could not be scheduled.", error)
    }
  }

  @ReactMethod
  fun stopLegacy(promise: Promise) {
    NearbyLocationService.clearSession(context)
    context.stopService(Intent(context, NearbyLocationService::class.java))
    promise.resolve(null)
  }

  @ReactMethod
  fun stop(promise: Promise) {
    // Invalidate queued JS tasks before stopping the GPS listener.
    NearbyLocationService.clearSession(context)
    NearbyLocationJobService.cancel(context)
    context.stopService(Intent(context, NearbyLocationService::class.java))
    promise.resolve(null)
  }
}
