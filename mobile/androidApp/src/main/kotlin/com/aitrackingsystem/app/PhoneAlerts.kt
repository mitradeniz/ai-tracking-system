package com.aitrackingsystem.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings as SystemSettings
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** What Android asks and says about notifications. To be made with its activity; "look" each time that comes to the front. */
class PhoneAlerts(private val activity: ComponentActivity, private val app: TrackerApp) : Alerts {
    override var allowed by mutableStateOf(true)
        private set
    override var unrestricted by mutableStateOf(true)
        private set
    override val maker = activity.packageManager.resolveActivity(Intent().setComponent(MIUI), 0) != null

    private val asking = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { yes ->
        look()
        if (yes && !unrestricted) unrestrict()
    }

    fun look() {
        allowed = activity.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        unrestricted = activity.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(activity.packageName)
        app.watch()
    }

    override fun turn(on: Boolean) {
        app.settings.alerts(on)
        if (!on) app.bell.clear()
        look()
        if (on) if (!allowed) allow() else if (!unrestricted) unrestrict()
    }

    override fun allow() {
        // The system asks twice at most; after that only its settings help.
        val asks = Build.VERSION.SDK_INT >= 33 && (!app.askedSystem || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))
        if (asks) {
            app.askedSystem = true
            asking.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else open(Intent(SystemSettings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(SystemSettings.EXTRA_APP_PACKAGE, activity.packageName))
    }

    // Google's store takes this only from some apps. This one is not in a store, and staying connected is what it is for.
    @SuppressLint("BatteryLife")
    override fun unrestrict() = open(Intent(SystemSettings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${activity.packageName}")))

    override fun openMaker() = open(Intent().setComponent(MIUI))

    private fun open(intent: Intent) {
        try {
            activity.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            activity.startActivity(Intent(SystemSettings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")))
        } catch (e: SecurityException) {
            activity.startActivity(Intent(SystemSettings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")))
        }
    }

    private companion object {
        val MIUI = ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")
    }
}
