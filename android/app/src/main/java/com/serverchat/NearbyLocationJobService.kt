package com.roundup.app

import android.Manifest
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

/** OS-scheduled, bounded work. No foreground service, notification or stored GPS queue. */
class NearbyLocationJobService : JobService(), LocationListener, HeadlessJsTaskEventListener {
  private val handler = Handler(Looper.getMainLooper())
  private var parameters: JobParameters? = null
  private var manager: LocationManager? = null
  private val cancellations = mutableListOf<CancellationSignal>()
  private var instanceListener: ReactInstanceEventListener? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var acceptedFix = false
  private val timeout = Runnable { finish() }

  override fun onStartJob(params: JobParameters): Boolean {
    val owner = params.extras.getString("owner") ?: return false
    val session = params.extras.getString("session") ?: return false
    if (!isActive(this, owner, session)) return false
    if (!hasPermission(this)) {
      cancel(this)
      return false
    }
    // Active app already has its faster, account-scoped foreground sync.
    if ((application as ReactApplication).reactHost?.currentReactContext?.lifecycleState == LifecycleState.RESUMED) return false
    parameters = params
    acceptedFix = false
    handler.postDelayed(timeout, 60_000L)
    val locations = getSystemService(LOCATION_SERVICE) as LocationManager
    manager = locations
    var requested = false
    for (provider in listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)) {
      try {
        if (!locations.isProviderEnabled(provider)) continue
        if (Build.VERSION.SDK_INT >= 30) {
          val cancellation = CancellationSignal()
          cancellations.add(cancellation)
          locations.getCurrentLocation(provider, cancellation, mainExecutor) { location ->
            if (location != null) onLocationChanged(location)
          }
        } else {
          @Suppress("DEPRECATION")
          locations.requestSingleUpdate(provider, this, Looper.getMainLooper())
        }
        requested = true
      } catch (_: Exception) { /* Another provider or the next scheduled run may succeed. */ }
    }
    if (!requested) {
      clearResources()
      parameters = null
      return false
    }
    return true
  }

  override fun onLocationChanged(location: Location) {
    val params = parameters ?: return
    val owner = params.extras.getString("owner") ?: return
    val session = params.extras.getString("session") ?: return
    if (acceptedFix || !isActive(this, owner, session) || !hasPermission(this) ||
        !location.hasAccuracy() || location.accuracy <= 0 || location.accuracy > 50 ||
        System.currentTimeMillis() - location.time !in 0..90_000) return
    acceptedFix = true
    releaseLocation()
    val host = (application as ReactApplication).reactHost ?: run { finish(); return }
    fun deliver(context: ReactContext) {
      if (parameters !== params || !isActive(this, owner, session)) return
      val data = Arguments.createMap().apply {
        putString("ownerId", owner)
        putString("sessionId", session)
        putDouble("latitude", location.latitude)
        putDouble("longitude", location.longitude)
        putDouble("accuracy", location.accuracy.toDouble())
        putDouble("sampledAt", location.time.toDouble())
      }
      try {
        val tasks = HeadlessJsTaskContext.getInstance(context)
        taskContext = tasks
        tasks.addTaskEventListener(this)
        taskId = tasks.startTask(HeadlessJsTaskConfig("RoundupNearbyLocation", data, 25_000L, true))
      } catch (_: Exception) { finish() }
    }
    val current = host.currentReactContext
    if (current != null) deliver(current)
    else {
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          host.removeReactInstanceEventListener(this)
          instanceListener = null
          handler.post { deliver(context) }
        }
      }
      instanceListener = listener
      host.addReactInstanceEventListener(listener)
      host.start()
    }
  }

  override fun onHeadlessJsTaskStart(taskId: Int) {}
  override fun onHeadlessJsTaskFinish(taskId: Int) { if (this.taskId == taskId) finish() }
  override fun onStopJob(params: JobParameters): Boolean {
    parameters = null
    clearResources()
    return false // No rapid retries: the next periodic window is sufficient.
  }
  override fun onDestroy() {
    parameters = null
    clearResources()
    super.onDestroy()
  }
  private fun finish() {
    val params = parameters ?: return
    parameters = null
    clearResources()
    jobFinished(params, false)
  }
  private fun releaseLocation() {
    try { manager?.removeUpdates(this) } catch (_: SecurityException) { /* Permission revoked during the job. */ }
    cancellations.forEach { it.cancel() }
    cancellations.clear()
  }
  private fun clearResources() {
    handler.removeCallbacks(timeout)
    releaseLocation()
    instanceListener?.let { (application as ReactApplication).reactHost?.removeReactInstanceEventListener(it) }
    instanceListener = null
    val tasks = taskContext
    val id = taskId
    tasks?.removeTaskEventListener(this)
    taskContext = null
    taskId = null
    if (tasks != null && id != null && tasks.isTaskRunning(id)) tasks.finishTask(id)
  }
  override fun onProviderDisabled(provider: String) {}
  override fun onProviderEnabled(provider: String) {}
  @Deprecated("Legacy Android callback")
  override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

  companion object {
    private const val JOB_ID = 17022
    private const val PREFS = "roundup-nearby-periodic"
    fun hasPermission(context: Context): Boolean =
      context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED &&
        (Build.VERSION.SDK_INT < 29 || context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED)

    fun isActive(context: Context, owner: String, session: String): Boolean {
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      return owner.isNotBlank() && session.isNotBlank() && prefs.getString("owner", null) == owner && prefs.getString("session", null) == session
    }
    fun schedule(context: Context, owner: String, session: String): Boolean {
      if (!hasPermission(context)) return false
      val scheduler = context.getSystemService(JOB_SCHEDULER_SERVICE) as JobScheduler
      val existing = scheduler.getPendingJob(JOB_ID)
      if (isActive(context, owner, session) && existing != null) return true
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("owner", owner).putString("session", session).apply()
      val extras = PersistableBundle().apply { putString("owner", owner); putString("session", session) }
      val builder = JobInfo.Builder(JOB_ID, ComponentName(context, NearbyLocationJobService::class.java))
        .setExtras(extras).setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPersisted(false)
      if (Build.VERSION.SDK_INT >= 26) builder.setRequiresBatteryNotLow(true)
      val scheduled = scheduler.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
      if (!scheduled) cancel(context)
      return scheduled
    }
    fun cancel(context: Context) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
      (context.getSystemService(JOB_SCHEDULER_SERVICE) as JobScheduler).cancel(JOB_ID)
    }
  }
}
