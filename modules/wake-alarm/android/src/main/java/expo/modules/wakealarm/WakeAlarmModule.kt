package expo.modules.wakealarm

import android.content.Context
import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.roundToInt

class WakeAlarmModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("WakeAlarm")

    Function("schedule") { hour: Int, minute: Int, days: List<Int> -> Alarm.schedule(context, hour, minute, days) }
    Function("test") { seconds: Int -> Alarm.test(context, seconds) }
    Function("cancel") { Alarm.cancel(context) }
    Function("nextAt") { Alarm.nextAt(context) }
    Function("stopRinging") { Alarm.stopRinging(context) }

    /** The phone's media volume, 0 to 1: it may have been left at nothing. */
    Function("setMediaVolume") { level: Double ->
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      audio.setStreamVolume(AudioManager.STREAM_MUSIC, (max * level.coerceIn(0.0, 1.0)).roundToInt(), 0)
    }

    /** Back to staying behind the lock screen. */
    Function("done") {
      appContext.currentActivity?.let { activity -> activity.runOnUiThread { overLockScreen(activity, false) } }
    }
  }
}
