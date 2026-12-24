package com.aitrackingsystem.shared

import kotlinx.coroutines.flow.MutableStateFlow

/**
 * How long the hub can keep a sleeping phone awake. What it sends is read with the processor awake, and a hub that never stops
 * sending would empty the battery. So there is a store of half an hour, which fills again half as fast as time goes by. When it is
 * used up the phone may sleep between two words; the alarm of AppModel.tick still wakes it, as often as the system lets it.
 */
internal class WakeBudget(private val awake: Awake, private val now: () -> Long = ::nowMillis) {
    /** "left" at the time "at"; the phone is kept awake until "until". */
    private data class Held(val left: Long, val at: Long, val until: Long, val given: Long = 0)

    private val held = MutableStateFlow(Held(MOST, now(), 0))

    /** From now for that long, or as long as there is. A shorter time than was asked for before always holds. "alarm": the phone's own. */
    fun stay(ms: Long, alarm: Boolean = false) {
        while (true) {
            val was = held.value
            val t = now()
            // The phone's clock can be set back.
            val gone = (t - was.at).coerceAtLeast(0)
            val used = (minOf(t, was.until) - was.at).coerceIn(0, gone)
            val left = (was.left - used + gone / 2).coerceIn(0, MOST)
            val given = if (alarm) ms else minOf(ms, maxOf(left, was.until - t))
            if (!held.compareAndSet(was, Held(left, t, t + given, given))) continue
            if (given > 0) awake.stay(given)
            return
        }
    }

    companion object {
        const val MOST = 30 * 60_000L
    }
}
