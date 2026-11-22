package com.roundup.app

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.*
import android.os.*

/** User-started location FGS. Never restarts after force-stop/reboot without opening the app. */
class NearbyLocationService : Service(), LocationListener {
  private lateinit var manager: LocationManager
  private var ownerId = ""
  private var sessionId = ""
  private var lastSent: Location? = null

  override fun onBind(intent: Intent?) = null

  override fun onCreate() {
    super.onCreate()
    manager = getSystemService(LOCATION_SERVICE) as LocationManager
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val owner = intent?.getStringExtra("ownerId")
    val session = intent?.getStringExtra("sessionId")
    if (owner.isNullOrBlank() || session.isNullOrBlank() || !isActive(this, owner, session) ||
        checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        val channel = NotificationChannel(CHANNEL, "Nearby location", NotificationManager.IMPORTANCE_LOW)
        channel.description = "Location updates while your nearby profile is visible"
        channel.setSound(null, null)
        (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
      }
      val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
      val notification = builder.setSmallIcon(R.drawable.ic_roundup_notification)
        .setContentTitle("Your nearby profile is visible")
        .setContentText("Tap to open Roundup. Use Hide to stop sharing your nearby location.")
        .setContentIntent(open).setOngoing(true).setShowWhen(false)
        .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_SERVICE).build()
      if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      else startForeground(NOTIFICATION_ID, notification)
      if (ownerId != owner || sessionId != session) {
        manager.removeUpdates(this)
        lastSent = null
      }
      ownerId = owner
      sessionId = session
      for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
        if (manager.allProviders.contains(provider)) {
          manager.requestLocationUpdates(provider, 20_000L, 0f, this, Looper.getMainLooper())
        }
      }
    } catch (_: Exception) {
      clearSession(this)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onLocationChanged(location: Location) {
    if (!isActive(this, ownerId, sessionId) || !location.hasAccuracy() || location.accuracy > 50f ||
        location.accuracy <= 0 || System.currentTimeMillis() - location.time !in 0..90_000) return
    val previous = lastSent
    if (previous != null) {
      val elapsed = (location.elapsedRealtimeNanos - previous.elapsedRealtimeNanos) / 1_000_000
      // Moving: at most one upload / 20 s. Stationary: a fresh heartbeat / minute.
      if (elapsed < 20_000 || (previous.distanceTo(location) < 10f && elapsed < 60_000)) return
    }
    lastSent = Location(location)
    try {
      startService(Intent(this, NearbyLocationTaskService::class.java)
        .putExtra("ownerId", ownerId).putExtra("sessionId", sessionId)
        .putExtra("latitude", location.latitude).putExtra("longitude", location.longitude)
        .putExtra("accuracy", location.accuracy.toDouble()).putExtra("sampledAt", location.time.toDouble()))
    } catch (_: Exception) { /* The next fresh fix retries; never queue old coordinates. */ }
  }

  override fun onProviderDisabled(provider: String) {}
  override fun onProviderEnabled(provider: String) {}
  @Deprecated("Legacy Android callback")
  override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

  override fun onDestroy() {
    manager.removeUpdates(this)
    clearSession(this)
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "roundup-nearby-location"
    private const val NOTIFICATION_ID = 17021
    private const val PREFS = "roundup-nearby-tracking"
    fun prepareSession(context: Context, owner: String, session: String) {
      context.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("owner", owner).putString("session", session).apply()
    }
    fun clearSession(context: Context) { context.getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply() }
    fun isActive(context: Context, owner: String, session: String): Boolean {
      val prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE)
      return owner.isNotBlank() && session.isNotBlank() && prefs.getString("owner", null) == owner &&
        prefs.getString("session", null) == session
    }
  }
}
