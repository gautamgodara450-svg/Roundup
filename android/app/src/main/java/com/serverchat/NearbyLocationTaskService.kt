package com.roundup.app

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class NearbyLocationTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val extras = intent?.extras ?: return null
    val owner = extras.getString("ownerId") ?: return null
    val session = extras.getString("sessionId") ?: return null
    if (!NearbyLocationService.isActive(this, owner, session)) return null
    return HeadlessJsTaskConfig("RoundupNearbyLocation", Arguments.fromBundle(extras), 60_000L, true)
  }
}
