package com.aitrackingsystem.app

import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity

/**
 * The list of recent apps shows nothing of this app, whatever page it is on. The person's own screenshots still work.
 * What must not be photographed at all is kept by [Unpictured].
 */
abstract class UnlistedActivity : ComponentActivity() {
    private var covered = emptyList<View>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The picture that the list keeps of an app. Android 12 can leave it out with FLAG_SECURE only, and that forbids screenshots.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
    }

    /**
     * Opened straight from the app, the list shows no picture but the app's own windows, still at work. This is told as soon as the
     * list begins to open; to stop or to lose the focus would be too late, or come with the app's own sheets as well.
     */
    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        // Next to another app it goes on being read while the person is busy with the other one.
        cover(!isTopResumedActivity && !isInMultiWindowMode)
    }

    /** From the list it can go straight to a half of the screen, and the other half has the person. */
    override fun onMultiWindowModeChanged(isInMultiWindowMode: Boolean, newConfig: Configuration) {
        super.onMultiWindowModeChanged(isInMultiWindowMode, newConfig)
        if (isInMultiWindowMode) cover(false)
    }

    /** With a layer in front of each window, sheets too: Android does not draw the alpha of a window's root. */
    private fun cover(on: Boolean) {
        covered.forEach { it.foreground = null }
        covered = if (on) WindowInspector.getGlobalWindowViews().onEach { it.foreground = ColorDrawable(Color.BLACK) } else emptyList()
    }
}
