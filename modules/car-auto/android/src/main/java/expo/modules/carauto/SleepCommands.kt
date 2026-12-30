package expo.modules.carauto

import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult

/**
 * The direct link with the sleep app (nl.jurry0503.sleep), over the media session it already
 * connects to. The names and argument keys must match its `ResonusLink`.
 */
@OptIn(UnstableApi::class)
internal object SleepCommands {
  const val PACKAGE = "nl.jurry0503.sleep"
  private const val STOP = "resonus.sleep.STOP" // "seconds": fade out this long, then pause
  private const val CANCEL = "resonus.sleep.CANCEL" // call off a fade in progress
  private const val PLAY = "resonus.sleep.PLAY" // "id": play "playlist:<id>" shuffled
  private const val HISTORY = "resonus.sleep.HISTORY" // what played when
  val ALL = listOf(STOP, CANCEL, PLAY, HISTORY)

  fun handle(action: String, args: Bundle): SessionResult {
    if (action == HISTORY) return SessionResult(SessionResult.RESULT_SUCCESS, history())
    // The rest is done by the app's JS side, which has to be running.
    val module = CarAutoModule.instance
    if (module == null || !CarAutoModule.ready) return SessionResult(SessionError.ERROR_INVALID_STATE)
    when (action) {
      STOP -> module.emitTransport("sleepStop", args.getInt("seconds", 90).toDouble())
      CANCEL -> module.emitTransport("sleepCancel", null)
      PLAY -> module.emitTransportString("sleepPlay", args.getString("id").orEmpty())
    }
    return SessionResult(SessionResult.RESULT_SUCCESS)
  }

  private fun history(): Bundle {
    val s = CarPlaybackMirror.sleepLog.segments()
    return Bundle().apply {
      putStringArray("ids", s.map { it.id }.toTypedArray())
      putStringArray("titles", s.map { it.title }.toTypedArray())
      putStringArray("artists", s.map { it.artist }.toTypedArray())
      putLongArray("starts", s.map { it.startMs }.toLongArray())
      putLongArray("offsets", s.map { it.offsetMs }.toLongArray())
      putLongArray("ends", s.map { it.endMs }.toLongArray())
    }
  }
}
