package com.aitrackingsystem.app

import android.app.Application
import android.app.Dialog
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.Window
import android.view.WindowManager
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals

/** Notes what is said about the picture in the list: Robolectric does not. */
class NotingActivity : UnlistedActivity() {
    var pictured: Boolean? = null
    var besideAnother = false

    override fun setRecentsScreenshotEnabled(enabled: Boolean) {
        pictured = enabled
    }

    override fun isInMultiWindowMode() = besideAnother
}

/** The list of recent apps shows nothing of the app: neither the picture it keeps, nor the windows it shows when opened from the app. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UnlistedTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val controller by lazy {
        shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, NotingActivity::class.java))
        Robolectric.buildActivity(NotingActivity::class.java).setup().also { it.get().setContentView(page(it.get())) }
    }
    private val activity get() = controller.get()

    private fun page(on: Context = activity) = View(on).apply { setBackgroundColor(Color.RED) }

    /** The colour of the page as the window draws it, near its lower end: a value set on the window says nothing about that. */
    private fun Window.drawn(): Int {
        val size = View.MeasureSpec.makeMeasureSpec(SIDE, View.MeasureSpec.EXACTLY)
        decorView.measure(size, size)
        decorView.layout(0, 0, SIDE, SIDE)
        return Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888).also { decorView.draw(Canvas(it)) }.getPixel(SIDE / 2, SIDE * 3 / 4)
    }

    @Test
    fun theListKeepsNoPictureAndThePersonCanStillTakeOne() {
        assertEquals(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) false else null, activity.pictured)
        assertEquals(0, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE)
    }

    @Test
    fun everyWindowIsCoveredWhileTheAppIsNotInFrontAndComesBack() {
        controller.topActivityResumed(true)
        val sheet = Dialog(activity).apply { setContentView(page()); show() }
        fun seen() = listOf(activity.window, sheet.window!!).map { it.drawn() }
        assertEquals(listOf(Color.RED, Color.RED), seen(), "in front")
        controller.topActivityResumed(false)
        assertEquals(listOf(Color.BLACK, Color.BLACK), seen(), "the list opens")
        controller.topActivityResumed(true)
        assertEquals(listOf(Color.RED, Color.RED), seen(), "in front again")
    }

    @Test
    fun nextToAnotherAppItCanStillBeRead() {
        controller.topActivityResumed(true)
        activity.besideAnother = true
        controller.topActivityResumed(false)
        assertEquals(Color.RED, activity.window.drawn())
    }

    @Test
    fun fromTheListToAHalfOfTheScreenItComesBack() {
        controller.topActivityResumed(false)
        assertEquals(Color.BLACK, activity.window.drawn())
        activity.onMultiWindowModeChanged(true, activity.resources.configuration)
        assertEquals(Color.RED, activity.window.drawn())
    }
}

private const val SIDE = 600
