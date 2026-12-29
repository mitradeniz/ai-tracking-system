package com.aitrackingsystem.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.Asked
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.Told
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultView
import com.aitrackingsystem.shared.seenText
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onCompletion
import org.jetbrains.compose.resources.getPluralString
import org.jetbrains.compose.resources.getString
import java.util.Calendar

/**
 * The phone's notifications: one for each thing that waits for the person, and the one that Android asks of an app
 * that stays connected. "open" makes what a tap does; null: just the app.
 */
class Bell(private val context: Context, private val prefs: Prefs, private val settings: Settings, private val icon: Int, private val open: (Opening?) -> PendingIntent) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    /** What a notification says now, so that it is written again only when that changes. "details": not for everybody. */
    private data class Words(val title: String, val text: String?, val project: String?, val details: Boolean)

    private val written = mutableMapOf<String, Words>()
    private var grouped = 0

    /** Whose turn it is to write notifications; null: nobody's. One that is still at it when all are cleared writes no more. */
    private var turn: Any? = null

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
     * details, whatever the phone's own settings are, and whether there is a connection or not. "again": the phone (or the
     * app) started anew, which took the notifications away: what was told already comes back without a sound.
     */
    suspend fun follow(states: Flow<UiState>, looking: () -> Boolean, locked: StateFlow<Boolean>, again: Boolean) {
        val told = Told(prefs)
        val mine = Any()
        synchronized(this) { turn = mine }
        var restore = again
        var late = emptySet<String>()
        combine(states, locked, ::Pair).onCompletion { synchronized(this@Bell) { if (turn === mine) turn = null } }.collect { (state, hidden) ->
            val c = told.next(state, looking())
            // One that the person has swiped away is not written again.
            val all = manager.activeNotifications
            val there = all.filter { it.id == ID }.associate { it.tag to it.notification }
            val several = state.projects.size > 1
            val n = c.notices(there.keys, hidden, restore, late)
            for (key in n.remove) mine.does {
                manager.cancel(key, ID)
                written.remove(key)
            }
            // First what must not be read by anybody.
            for (key in n.cover) mine.cover(key, there.getValue(key))
            for (a in n.write) {
                val channel = if (a in c.new) (if (settings.quiet?.holds(minuteOfDay()) == true) SILENT else LOUD) else there[a.key]?.channelId ?: SILENT
                mine.write(a.key, words(a, hidden || c.refused, several), a.key in there) { notification(it, channel, a.since, open(opening(a))) }
            }
            mine.together((there.keys - n.remove + n.write.map { it.key }).size, all.any { it.id == GROUP_ID })
            if (c.certain) {
                late = if (restore) c.unheard else late intersect c.unheard
                restore = false
            }
        }
    }

    /**
     * Tells that somebody opened the vault with its recovery page, for as long as it runs: once for each time, and until the person says in
     * the app that they know. It names nothing that is in the vault; on the lock screen it says no more than the others. "looking", "again": as
     * for "follow". With a number of its own, as it is no project's: "follow" does not touch it.
     */
    suspend fun vault(views: Flow<VaultView>, looking: () -> Boolean, locked: StateFlow<Boolean>, again: Boolean) =
        news(views, { v -> setOfNotNull(v.kitUsed?.toString()) to (v.kitUsed ?: 0) }, looking, locked, again, VAULT_ID, VAULT, TOLD_KIT, null) { at ->
            Words(getString(Res.string.vault_notice), getString(Res.string.vault_notice_text, clockText(at)), null, details = true)
        }

    /**
     * Tells that the service held back an answer and ended an approval, for as long as it runs: with a sound once for each request, one
     * notification for all of them, and gone when the person has read it in the app. It names neither item nor site, not even while the phone is
     * unlocked: that stands in the vault only. "looking", "again": as for "follow".
     */
    suspend fun vaultHeld(views: Flow<VaultView>, looking: () -> Boolean, locked: StateFlow<Boolean>, again: Boolean) =
        news(views, { v -> v.held.flatMapTo(mutableSetOf()) { it.reqs } to (v.held.maxOfOrNull { it.at } ?: 0) }, looking, locked, again, HELD_ID, HELD, TOLD_HELD, Opening.Vault) {
            Words(getString(Res.string.vault_notice_held), getString(Res.string.vault_notice_held_text), null, details = true)
        }

    /** What the person has to know once. "of": what there is to know now, by names of its own, and since when; "pref": where those that were told are kept. */
    private suspend fun news(
        views: Flow<VaultView>, of: (VaultView) -> Pair<Set<String>, Long>, looking: () -> Boolean, locked: StateFlow<Boolean>, again: Boolean,
        id: Int, tag: String, pref: String, opening: Opening?, words: suspend (Long) -> Words,
    ) {
        var restore = again
        // While the vault is still being read from the disk nothing is known of it.
        combine(views.filter { it.stage != VaultView.Stage.Loading }, locked) { v, hidden -> of(v) to hidden }.distinctUntilChanged().collect { (now, hidden) ->
            val (all, at) = now
            if (all.isEmpty()) {
                manager.cancel(tag, id)
                prefs.set(pref, null)
                return@collect
            }
            val there = manager.activeNotifications.find { it.id == id }?.notification
            val new = (all - prefs.get(pref)?.split(' ').orEmpty().toSet()).isNotEmpty()
            prefs.set(pref, all.joinToString(" "))
            // Told before and swiped away, or the app is in front, where it stands on the first page.
            if (if (new) looking() else there == null && !restore) return@collect
            restore = false
            val channel = if (new) (if (settings.quiet?.holds(minuteOfDay()) == true) SILENT else LOUD) else there?.channelId ?: SILENT
            // One from before would keep the next from making a sound.
            if (new && there != null) manager.cancel(tag, id)
            channels()
            manager.notify(tag, id, notification(if (hidden) covered() else words(at), channel, at, open(opening), tag))
        }
    }

    /**
     * Tells that a chat or the person's browser asks for something of the vault, for as long as it runs: with a sound once for each request, one notification for all
     * of them, and gone when none waits any more. It names nothing at all, not even while the phone is unlocked: address, account and
     * reason stand in the app only, and only there it is approved. The service asks again every few minutes, so one that was told before the app
     * started anew comes back without a sound.
     */
    suspend fun vaultAsks(views: Flow<VaultView>, looking: () -> Boolean, locked: StateFlow<Boolean>) {
        var known = emptySet<String>()
        combine(views.filter { it.stage != VaultView.Stage.Loading }, locked) { v, hidden -> v.wanted to hidden }.distinctUntilChanged().collect { (asks, hidden) ->
            val come = asks.keys - known
            known = asks.keys
            if (asks.isEmpty()) return@collect manager.cancel(ASKS, ASKS_ID)
            val told = prefs.get(TOLD_ASKS)?.split(' ').orEmpty()
            val new = come - told.toSet()
            if (new.isNotEmpty()) prefs.set(TOLD_ASKS, (told + new).takeLast(MAX_TOLD).joinToString(" "))
            val there = manager.activeNotifications.find { it.id == ASKS_ID }?.notification
            // The app is in front, where it stands on the first page; or this one was swiped away.
            if (if (come.isNotEmpty()) looking() else there == null) return@collect
            val channel = if (new.isNotEmpty()) (if (settings.quiet?.holds(minuteOfDay()) == true) SILENT else LOUD) else there?.channelId ?: SILENT
            if (new.isNotEmpty() && there != null) manager.cancel(ASKS, ASKS_ID)
            channels()
            val words = if (hidden) covered() else Words(getString(Res.string.vault_notice_ask), getString(Res.string.vault_notice_ask_text), null, details = true)
            manager.notify(ASKS, ASKS_ID, notification(words, channel, asks.values.max(), open(Opening.Vault), ASKS))
        }
    }

    /** Takes the details out of one that is there. */
    private suspend fun Any.cover(key: String, old: Notification) =
        write(key, covered(), true) { notification(it, old.channelId, old.`when`, old.contentIntent) }

    /**
     * Nobody will hide what is there when the phone is locked: all of it says no details from now on. "ending": the one whose turn
     * it is stops; else nothing is done as long as there is one.
     */
    suspend fun coverAll(ending: Boolean) {
        val mine = Any()
        synchronized(this) {
            if (turn != null && !ending) return
            turn = mine
        }
        useLanguage(settings.language)
        for (n in manager.activeNotifications) if (n.id == ID) mine.cover(n.tag, n.notification)
        else if (n.id == VAULT_ID || n.id == ASKS_ID || n.id == HELD_ID) manager.notify(n.tag, n.id, notification(covered(), n.notification.channelId, n.notification.`when`, n.notification.contentIntent, n.tag))
        synchronized(this) { if (turn === mine) turn = null }
    }

    private inline fun Any.does(work: () -> Unit) = synchronized(this@Bell) { if (turn === this) work() }

    /** Written only when it says something else than before, or is not there. */
    private suspend fun Any.write(key: String, words: Words, there: Boolean, made: suspend (Words) -> Notification) {
        if (there && synchronized(this@Bell) { written[key] } == words) return
        val n = made(words)
        does {
            written[key] = words
            manager.notify(key, ID, n)
        }
    }

    /**
     * More than one are put together, by the app: else the system does it in its own way, and a tap on what it makes
     * takes them all away. This one says no details and makes no sound. It goes with the last one only: Android takes away
     * with it all that are still under it. "there": it is there now.
     */
    private suspend fun Any.together(count: Int, there: Boolean) {
        if (count == 0) return if (there) does { manager.cancel(GROUP_ID) } else Unit
        if (if (there) synchronized(this@Bell) { grouped } == count else count == 1) return
        useLanguage(settings.language)
        val n = Notification.Builder(context, LOUD).setSmallIcon(icon).setContentTitle(getPluralString(Res.plurals.notice_several, count, count))
            .setGroup(LOUD).setGroupSummary(true).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open(null)).build()
        does {
            grouped = count
            manager.notify(GROUP_ID, n)
        }
    }

    /** Takes all away, and ends "follow"'s turn: without it nobody would hide them, or take them back. */
    fun clear() = synchronized(this) {
        turn = null
        for (n in manager.activeNotifications) if (n.id == ID) manager.cancel(n.tag, ID)
        manager.cancel(GROUP_ID)
        manager.cancel(VAULT, VAULT_ID)
        manager.cancel(ASKS, ASKS_ID)
        manager.cancel(HELD, HELD_ID)
        written.clear()
        grouped = 0
    }

    private fun opening(a: Asked) = when (a) {
        is Asked.Question -> Opening(a.view.id, task = a.waiting.task)
        is Asked.Prepared -> Opening(a.view.id, request = a.request.id)
    }

    private suspend fun words(a: Asked, hidden: Boolean, several: Boolean): Words {
        useLanguage(settings.language)
        if (hidden) return covered()
        return when (a) {
            is Asked.Question -> words(a, several)
            is Asked.Prepared -> words(a)
        }
    }

    /** What a chat prepared. It is decided in the app, where all of it is shown; here nothing hangs on it. */
    private suspend fun words(a: Asked.Prepared): Words {
        val (what, args) = requestWords(a.request)
        val text = getString(what, *args.map(::seenText).toTypedArray())
        val by = a.request.shown.by
        return Words(getString(Res.string.notice_request, seenText(by.name).ifEmpty { by.chat }), text.take(MAX_TEXT), seenText(a.about), details = true)
    }

    private suspend fun words(a: Asked.Question, several: Boolean): Words {
        val w = a.waiting
        val who = a.view.board?.chat(w.agent) ?: getString(Res.string.ask_someone)
        val (reason, args) = w.question?.let(::reasonWords) ?: (whatWords(w.kind) to emptyList())
        val text = if (reason == null) w.question?.let { w.line(it) } else getString(reason, *args.toTypedArray())
        return Words("${w.task} · ${getString(askWords(w.kind), who)}", text?.take(MAX_TEXT), a.view.name.takeIf { several }, details = true)
    }

    private suspend fun covered() = Words(getString(Res.string.notice_hidden), null, null, details = false)

    /**
     * One with details is not for the lock screen at all, and Android itself sees to that. So it is not read there either when the
     * phone is locked and nobody is left to put the one without details in its place: the system may have ended the app.
     */
    private fun notification(words: Words, channel: String, since: Long, tap: PendingIntent, group: String = LOUD): Notification =
        Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setContentTitle(words.title).setContentText(words.text).setSubText(words.project)
            .setStyle(words.text?.let { Notification.BigTextStyle().bigText(it) })
            .setWhen(since).setShowWhen(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setGroup(group).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .setVisibility(if (words.details) Notification.VISIBILITY_SECRET else Notification.VISIBILITY_PUBLIC)
            .setContentIntent(tap)
            .setAutoCancel(true).setOnlyAlertOnce(true)
            .build()

    private fun minuteOfDay() = Calendar.getInstance().run { get(Calendar.HOUR_OF_DAY) * 60 + get(Calendar.MINUTE) }

    companion object {
        /** The number of the notification that belongs to the service; the others have their question's name and one number. */
        const val WATCH_ID = 1
        private const val ID = 2
        private const val GROUP_ID = 3
        private const val VAULT_ID = 4
        private const val VAULT = "vault"
        private const val TOLD_KIT = "told.kit"
        private const val ASKS_ID = 5
        private const val ASKS = "vault-asks"
        private const val TOLD_ASKS = "told.asks"
        private const val MAX_TOLD = 50
        private const val HELD_ID = 6
        private const val HELD = "vault-held"
        private const val TOLD_HELD = "told.held"
        private const val LOUD = "waiting"
        private const val SILENT = "waiting-quiet"
        private const val WATCH = "watch"
        private const val MAX_TEXT = 500
    }
}
