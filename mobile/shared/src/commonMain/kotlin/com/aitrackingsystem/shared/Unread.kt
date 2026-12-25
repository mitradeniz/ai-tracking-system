package com.aitrackingsystem.shared

import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/**
 * The documents that could not be read from the hub, and when each is asked for again: after one second, then twice as
 * long each time it fails, at most 30 seconds. Each has a wait of its own, so one that keeps failing delays no other.
 */
internal class Unread(private val clock: TimeSource.WithComparableMarks = TimeSource.Monotonic) {
    data class Place(val project: String, val name: String)
    private class Again(val wait: Duration, val at: ComparableTimeMark)

    private val places = mutableMapOf<Place, Again>()

    fun failed(place: Place) {
        val wait = places[place]?.let { (it.wait * 2).coerceAtMost(LONGEST) } ?: FIRST
        places[place] = Again(wait, clock.markNow() + wait)
    }

    /** It was read, or there is nothing to ask for again. */
    fun settled(place: Place) {
        places.remove(place)
    }

    /** Only these projects are there any more. */
    fun only(projects: Set<String>) {
        places.keys.removeAll { it.project !in projects }
    }

    fun clear() = places.clear()

    /** The next one, and how long until then (zero: now); null: none. */
    fun next(): Pair<Place, Duration>? =
        places.minByOrNull { it.value.at }?.let { (place, again) -> place to (again.at - clock.markNow()).coerceAtLeast(Duration.ZERO) }

    private companion object {
        val FIRST = 1.seconds
        val LONGEST = 30.seconds
    }
}
