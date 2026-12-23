package com.aitrackingsystem.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.Asked
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Told
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import org.jetbrains.compose.resources.getPluralString
import org.jetbrains.compose.resources.getString
import java.util.Calendar

/**
 * The phone's notifications: one for each thing that waits for the person, and the one that Android asks of an app
 * that stays connected. "open" makes what a tap does; null: just the app.
 */
class Bell(private val context: Context, private val prefs: Prefs, private val settings: Settings, private val icon: Int, private val open: (Opening?) -> PendingIntent) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    /** What a notification says now, so that it is written again only when that changes. */
    private data class Words(val title: String, val text: String?, val project: String?)

    private val written = mutableMapOf<String, Words>()
    private var grouped = 0

    /** Made again each time: their names are in the app's language, which may have changed. What the person set for them stays. */
    private suspend fun channels() {
        useLanguage(settings.language)
        fun channel(id: String, name: String, importance: Int) = NotificationChannel(id, name, importance).apply { setShowBadge(id != WATCH) }
        manager.createNotificationChannels(
            listOf(
                channel(LOUD, getString(Res.string.channel_waiting), NotificationManager.IMPORTANCE_HIGH),
                channel(SILENT, getString(Res.string.channel_quiet), NotificationManager.IMPORTANCE_LOW),
                channel(WATCH, getString(Res.string.channel_watch), NotificationManager.IMPORTANCE_LOW),
            ),
        )
    }

    /** The one that is there as long as the app stays connected. */
    suspend fun watching(link: Link): Notification {
        channels()
        return Notification.Builder(context, WATCH)
            .setSmallIcon(icon)
            .setContentTitle(getString(if (link == Link.Live) Res.string.watch_live else if (link == Link.Refused) Res.string.away_refused else Res.string.watch_lost))
            .setContentIntent(open(null))
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setOngoing(true).setShowWhen(false)
            // Not put together with what waits.
            .setGroup(WATCH)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    /**
     * Tells what waits, for as long as it runs. "locked": the lock screen is there, or comes next; what is on it says no
     * details, whatever the phone's own settings are. "again": the phone (or the app) started anew, which took the
     * notifications away: what was told already comes back without a sound.
     */
    suspend fun follow(model: AppModel, looking: () -> Boolean, locked: StateFlow<Boolean>, again: Boolean) {
        val told = Told(prefs)
        var restore = again
        combine(model.state, locked, ::Pair).collect { (state, hidden) ->
            val c = told.next(state, looking()) ?: return@collect
            // One that the person has swiped away is not written again.
            val there = manager.activeNotifications.filter { it.id == ID }.associate { it.tag to it.notification.channelId }
            val several = state.projects.size > 1
            for (key in c.settled) {
                manager.cancel(key, ID)
                written.remove(key)
            }
            val shown = (there.keys - c.settled).toMutableSet()
            for (a in c.open) {
                val channel = if (a in c.new) (if (settings.quiet?.holds(minuteOfDay()) == true) SILENT else LOUD) else there[a.key] ?: if (restore) SILENT else continue
                val words = words(a, hidden, several)
                if (written.put(a.key, words) != words || a.key !in there) manager.notify(a.key, ID, notification(a, words, channel))
                shown += a.key
            }
            together(shown.size)
            restore = false
        }
    }

    /**
     * More than one are put together, by the app: else the system does it in its own way, and a tap on what it makes
     * takes them all away. This one says no details and makes no sound.
     */
    private suspend fun together(count: Int) {
        if (count == grouped) return
        grouped = count
        if (count < 2) return manager.cancel(GROUP_ID)
        useLanguage(settings.language)
        manager.notify(
            GROUP_ID,
            Notification.Builder(context, LOUD).setSmallIcon(icon).setContentTitle(getPluralString(Res.plurals.eye_you, count, count))
                .setGroup(LOUD).setGroupSummary(true).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open(null)).build(),
        )
    }

    fun clear() {
        for (n in manager.activeNotifications) if (n.id == ID) manager.cancel(n.tag, ID)
        manager.cancel(GROUP_ID)
        written.clear()
        grouped = 0
    }

    private suspend fun words(a: Asked, hidden: Boolean, several: Boolean): Words {
        useLanguage(settings.language)
        if (hidden) return Words(getString(Res.string.notice_hidden), null, null)
        val w = a.waiting
        val who = a.view.board?.chat(w.agent) ?: getString(Res.string.ask_someone)
        val (reason, args) = w.question?.let(::reasonWords) ?: (whatWords(w.kind) to emptyList())
        val text = if (reason == null) w.question else getString(reason, *args.toTypedArray())
        return Words("${w.task} · ${getString(askWords(w.kind), who)}", text?.take(MAX_TEXT), a.view.name.takeIf { several })
    }

    private suspend fun notification(a: Asked, words: Words, channel: String): Notification {
        fun made(w: Words) = Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setContentTitle(w.title).setContentText(w.text).setSubText(w.project)
            .setStyle(w.text?.let { Notification.BigTextStyle().bigText(it) })
            .setWhen(a.waiting.since).setShowWhen(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setGroup(LOUD).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
        return made(words)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(made(Words(getString(Res.string.notice_hidden), null, null)).build())
            .setContentIntent(open(Opening(a.view.id, a.waiting.task)))
            .setAutoCancel(true).setOnlyAlertOnce(true)
            .build()
    }

    private fun minuteOfDay() = Calendar.getInstance().run { get(Calendar.HOUR_OF_DAY) * 60 + get(Calendar.MINUTE) }

    companion object {
        /** The number of the notification that belongs to the service; the others have their question's name and one number. */
        const val WATCH_ID = 1
        private const val ID = 2
        private const val GROUP_ID = 3
        private const val LOUD = "waiting"
        private const val SILENT = "waiting-quiet"
        private const val WATCH = "watch"
        private const val MAX_TEXT = 500
    }
}
