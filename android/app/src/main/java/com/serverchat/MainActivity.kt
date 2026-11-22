package com.roundup.app

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewTreeObserver
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {
  var startupReady = false

  override fun onCreate(savedInstanceState: Bundle?) {
    // react-native-screens fragments must not be restored by Android.
    super.onCreate(null)
    val preferences = getSharedPreferences("roundup-window", 0)
    val systemDark = resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES
    val dark = when (preferences.getString("mode", "auto")) {
      "on" -> true
      "off" -> false
      else -> systemDark
    }
    val background = preferences.getInt(if (dark) "darkBackground" else "lightBackground", if (dark) Color.rgb(25, 21, 29) else Color.rgb(221, 206, 228))
    window.setBackgroundDrawable(ColorDrawable(background))
    window.statusBarColor = background
    window.navigationBarColor = background
    @Suppress("DEPRECATION")
    window.decorView.systemUiVisibility =
      if (dark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
    // Keep Android's default launch screen until local appearance/session
    // hydration has produced the first navigation frame. Never wait for feed APIs.
    val startedAt = SystemClock.uptimeMillis()
    val content = findViewById<View>(android.R.id.content)
    content.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        if (!startupReady && SystemClock.uptimeMillis() - startedAt < 12_000) return false
        content.viewTreeObserver.removeOnPreDrawListener(this)
        return true
      }
    })
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "Roundup"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
