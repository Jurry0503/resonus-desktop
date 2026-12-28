package expo.modules.wakealarm

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Lets the app show over the lock screen, only when the alarm is what opened it. */
class WakeAlarmPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      private var current: Activity? = null

      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
        current = activity
        if (isAlarm(activity.intent)) overLockScreen(activity, true)
      }

      override fun onNewIntent(intent: Intent): Boolean {
        if (isAlarm(intent)) current?.let { overLockScreen(it, true) }
        return false
      }

      override fun onDestroy(activity: Activity) {
        current = null
      }
    })

  private fun isAlarm(intent: Intent?) = intent?.data?.toString() == Alarm.LINK
}

internal fun overLockScreen(activity: Activity, on: Boolean) {
  if (Build.VERSION.SDK_INT >= 27) {
    activity.setShowWhenLocked(on)
    activity.setTurnScreenOn(on)
  }
}
