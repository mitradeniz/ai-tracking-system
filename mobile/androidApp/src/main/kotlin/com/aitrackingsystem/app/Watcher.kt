package com.aitrackingsystem.app

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.SystemClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

/**
 * Keeps the app, and with it its connection to the hub, while no screen of it is open, and tells the person what
 * waits (mobile/README.md says why it is of the type "specialUse"). It has no connection of its own: that is the model's.
 */
class Watcher : Service() {
    private val app get() = application as TrackerApp
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var following = false

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = app.lookAtLock(intent.action)
    }

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        registerReceiver(screen, IntentFilter().apply { for (a in listOf(Intent.ACTION_SCREEN_OFF, Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT)) addAction(a) })
        app.lookAtLock()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Within seconds of being started, each time.
        try {
            startForeground(Bell.WATCH_ID, runBlocking { app.bell.watching(app.model.state.value.link) })
        } catch (e: IllegalStateException) {
            // The system made it anew in the background and does not let it stay: until the app is opened, then.
            runBlocking { app.bell.coverAll(ending = true) }
            stopSelf()
            return START_NOT_STICKY
        }
        app.wakeLater()
        if (!following) {
            following = true
            val model = app.model
            val again = app.startedAnew()
            scope.launch { app.bell.follow(model.state, { app.visible }, app.locked, again) }
            model.vault?.let { v ->
                scope.launch { app.bell.vault(v.view, { app.visible }, app.locked, again) }
                scope.launch { app.bell.vaultAsks(v.view, { app.visible }, app.locked) }
                scope.launch { app.bell.vaultHeld(v.view, { app.visible }, app.locked, again) }
            }
            scope.launch {
                model.state.map { it.link }.distinctUntilChanged().collect { getSystemService(NotificationManager::class.java).notify(Bell.WATCH_ID, app.bell.watching(it)) }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        unregisterReceiver(screen)
        super.onDestroy()
    }
}

/** The phone started, the app was updated, or its clock rang: see TrackerApp.wakeLater. */
class Woken : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as TrackerApp
        if (app.watch() && intent.action == TICK) {
            app.model.tick()
            app.wakeLater()
        }
    }

    companion object {
        const val TICK = "com.aitrackingsystem.app.TICK"
        private const val EVERY = 5 * 60_000L

        private fun later(context: Context) = PendingIntent.getBroadcast(context, 0, Intent(context, Woken::class.java).setAction(TICK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** About that time, also while the phone sleeps: then the system lets it ring every nine minutes at most. */
        fun set(context: Context) = context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + EVERY, later(context))

        fun cancel(context: Context) = context.getSystemService(AlarmManager::class.java).cancel(later(context))
    }
}
