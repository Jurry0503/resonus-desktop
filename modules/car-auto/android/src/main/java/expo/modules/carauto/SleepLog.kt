package expo.modules.carauto

/**
 * What played when, for the sleep app's "where you dozed off". One segment per stretch of a song
 * played without a pause or a jump. Memory only: it is asked for while the music is still on.
 */
internal class SleepLog {
  data class Segment(
    val id: String,
    val title: String,
    val artist: String,
    /** When this stretch began (epoch ms), and how far into the song it was then. */
    val startMs: Long,
    var offsetMs: Long,
    var endMs: Long,
  )

  private val segments = ArrayDeque<Segment>()
  private var open = false

  @Synchronized
  fun update(id: String, title: String, artist: String, playing: Boolean, positionMs: Long, now: Long) {
    val last = segments.lastOrNull()?.takeIf { open && it.id == id }
    if (!playing) {
      // Count the time up to the pause, unless the song has changed meanwhile.
      last?.endMs = now
      open = false
      return
    }
    if (last != null) {
      val expected = last.offsetMs + (now - last.startMs)
      if (kotlin.math.abs(positionMs - expected) <= JUMP_MS) {
        last.endMs = now
        return
      }
      // Right after a song change the position can still be the previous song's.
      if (now - last.startMs <= SETTLE_MS) {
        last.offsetMs = positionMs - (now - last.startMs)
        last.endMs = now
        return
      }
    }
    segments.addLast(Segment(id, title, artist, now, positionMs, now))
    if (segments.size > MAX) segments.removeFirst()
    open = true
  }

  @Synchronized
  fun segments(): List<Segment> = segments.map { it.copy() }

  private companion object {
    const val JUMP_MS = 15_000L
    const val SETTLE_MS = 10_000L
    const val MAX = 200
  }
}
