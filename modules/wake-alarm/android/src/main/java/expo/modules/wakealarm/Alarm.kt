package expo.modules.wakealarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import java.util.Calendar

/** The one alarm: when it is, and the notification that rings for it. */
internal object Alarm {
  const val LINK = "resonus://alarm"
  private const val PREFS = "wake_alarm"
  private const val CHANNEL = "wake_alarm"
  private const val NOTIFICATION = 0x0A1A
  private const val REPEATING = 1
  private const val ONCE = 2
  /** It gives up ringing after this long. */
  private const val RING_MS = 10 * 60_000L

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun manager(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

  private fun open(context: Context): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(LINK))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun fire(context: Context, code: Int): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      code,
      Intent(context, AlarmReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  /** The next time it is `hour:minute` on one of `days` (0 is Sunday; none means every day). */
  private fun next(hour: Int, minute: Int, days: Set<Int>): Long {
    val now = System.currentTimeMillis()
    for (ahead in 0..7) {
      val at = Calendar.getInstance().apply {
        add(Calendar.DAY_OF_YEAR, ahead)
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, minute)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
      val day = at.get(Calendar.DAY_OF_WEEK) - 1
      if (at.timeInMillis > now && (days.isEmpty() || day in days)) return at.timeInMillis
    }
    return now + 24 * 3_600_000L
  }

  private fun setAt(context: Context, at: Long, code: Int) {
    manager(context).setAlarmClock(AlarmManager.AlarmClockInfo(at, open(context)), fire(context, code))
  }

  fun schedule(context: Context, hour: Int, minute: Int, days: List<Int>) {
    prefs(context).edit()
      .putBoolean("on", true)
      .putInt("hour", hour)
      .putInt("minute", minute)
      .putString("days", days.joinToString(","))
      .apply()
    reschedule(context)
  }

  /** Sets the repeating alarm again from what was saved, if it is on. */
  fun reschedule(context: Context) {
    val saved = prefs(context)
    if (!saved.getBoolean("on", false)) return
    val days = saved.getString("days", "").orEmpty().split(",").mapNotNull { it.toIntOrNull() }.toSet()
    val at = next(saved.getInt("hour", 7), saved.getInt("minute", 0), days)
    saved.edit().putLong("next", at).apply()
    setAt(context, at, REPEATING)
  }

  /** Rings once, a few seconds from now, to try it out. */
  fun test(context: Context, seconds: Int) = setAt(context, System.currentTimeMillis() + seconds * 1000L, ONCE)

  fun cancel(context: Context) {
    prefs(context).edit().putBoolean("on", false).remove("next").apply()
    manager(context).cancel(fire(context, REPEATING))
    manager(context).cancel(fire(context, ONCE))
    stopRinging(context)
  }

  fun nextAt(context: Context): Double? {
    val saved = prefs(context)
    return if (saved.getBoolean("on", false)) saved.getLong("next", 0L).toDouble() else null
  }

  /**
   * Rings with the phone's alarm sound until the app has the music going, so a
   * server that is away or a phone that closed the app still wakes you.
   */
  fun ring(context: Context) {
    val notifications = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      notifications.createNotificationChannel(
        NotificationChannel(CHANNEL, "Wake-up alarm", NotificationManager.IMPORTANCE_HIGH).apply {
          setSound(sound, attributes)
          enableVibration(true)
        },
      )
      Notification.Builder(context, CHANNEL).setTimeoutAfter(RING_MS)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context).setPriority(Notification.PRIORITY_MAX).setSound(sound, attributes)
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("Wake up")
      .setContentText("Tap to start your music")
      .setCategory(Notification.CATEGORY_ALARM)
      .setContentIntent(open(context))
      .setFullScreenIntent(open(context), true)
      .setAutoCancel(true)
      .build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    notifications.notify(NOTIFICATION, notification)
  }

  fun stopRinging(context: Context) {
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIFICATION)
  }
}
