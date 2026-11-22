package com.roundup.app

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.View
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** Keeps the launch window and React's first painted canvas in sync. */
class RoundupWindowModule(private val appContext: ReactApplicationContext) : ReactContextBaseJavaModule(appContext) {
  override fun getName() = "RoundupWindow"

  override fun getConstants(): Map<String, Any?> {
    val preferences = appContext.getSharedPreferences("roundup-window", 0)
    return mapOf(
      "startupPaletteId" to preferences.getString("paletteId", null),
      "startupDarkMode" to preferences.getString("mode", null),
      "startupRememberedSession" to if (preferences.contains("rememberedSession")) preferences.getBoolean("rememberedSession", false) else null,
    )
  }

  @ReactMethod
  fun saveStartupSession(signedIn: Boolean) {
    appContext.getSharedPreferences("roundup-window", 0).edit()
      .putBoolean("rememberedSession", signedIn).apply()
  }

  @ReactMethod
  fun saveStartupPreferences(paletteId: String, mode: String) {
    appContext.getSharedPreferences("roundup-window", 0).edit()
      .putString("paletteId", paletteId).putString("mode", mode).apply()
  }

  @ReactMethod
  fun setAppearance(background: String, dark: Boolean) = updateWindow(background, dark, false)

  @ReactMethod
  fun completeStartup(background: String, dark: Boolean) = updateWindow(background, dark, true)

  @ReactMethod
  fun saveStartupAppearance(lightBackground: String, darkBackground: String, mode: String) {
    try {
      appContext.getSharedPreferences("roundup-window", 0).edit()
        .putInt("lightBackground", Color.parseColor(lightBackground))
        .putInt("darkBackground", Color.parseColor(darkBackground))
        .putString("mode", mode).apply()
    } catch (_: IllegalArgumentException) { /* Ignore an invalid optional color. */ }
  }

  private fun updateWindow(background: String, dark: Boolean, ready: Boolean) {
    val color = try { Color.parseColor(background) } catch (_: IllegalArgumentException) { return }
    appContext.getSharedPreferences("roundup-window", 0).edit()
      .putInt("background", color).putBoolean("dark", dark).apply()
    appContext.runOnUiQueueThread {
      val activity = appContext.currentActivity ?: return@runOnUiQueueThread
      activity.window.setBackgroundDrawable(ColorDrawable(color))
      activity.window.statusBarColor = color
      activity.window.navigationBarColor = color
      @Suppress("DEPRECATION")
      // StatusBar is owned by React's active screen (Vids keeps light icons).
      val lightFlags = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
      @Suppress("DEPRECATION")
      val flags = activity.window.decorView.systemUiVisibility
      @Suppress("DEPRECATION")
      activity.window.decorView.systemUiVisibility = if (dark) flags and lightFlags.inv() else flags or lightFlags
      if (ready && activity is MainActivity) activity.startupReady = true
    }
  }
}
