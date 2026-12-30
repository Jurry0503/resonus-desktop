package expo.modules.carauto

import org.junit.Assert.assertEquals
import org.junit.Test

class SleepLogTest {
  private val log = SleepLog()
  private fun play(id: String, position: Long, now: Long, playing: Boolean = true) =
    log.update(id, "Song $id", "Artist", playing, position, now)

  @Test fun oneSegmentPerSong() {
    play("a", 0, 1_000)
    play("a", 5_000, 6_000)
    play("b", 0, 200_000)
    assertEquals(listOf("a", "b"), log.segments().map { it.id })
    assertEquals(6_000L, log.segments()[0].endMs)
  }

  @Test fun pauseStartsANewSegment() {
    play("a", 0, 0)
    play("a", 30_000, 30_000, playing = false)
    play("a", 30_000, 90_000)
    assertEquals(listOf(30_000L, 90_000L), log.segments().map { it.endMs })
    assertEquals(30_000L, log.segments()[1].offsetMs)
  }

  @Test fun aStalePositionRightAfterTheSongChangeIsCorrected() {
    play("b", 180_000, 0)
    play("b", 1_000, 1_000)
    assertEquals(1, log.segments().size)
    assertEquals(0L, log.segments()[0].offsetMs)
  }

  @Test fun aJumpLaterOnIsItsOwnSegment() {
    play("a", 0, 0)
    play("a", 20_000, 20_000)
    play("a", 100_000, 25_000)
    assertEquals(2, log.segments().size)
  }
}
