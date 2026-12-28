package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.BoardTask
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RequestAction
import com.aitrackingsystem.shared.RequestBy
import com.aitrackingsystem.shared.ShownRequest
import com.aitrackingsystem.shared.UiState
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What a tapped notification opens: the place where it is decided, and nothing is decided by it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h700dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OpeningTest {
    private fun request(n: Int) = ChatRequest("mac", "Mac mini", RequestAction.Folder, n.toLong(), ShownRequest("$n".padStart(16, '0'), "", "folder", RequestBy("claude-a", "Claude A", "Shop"), "Shop", folder = "~/code/f$n", why = "Reason $n"))
    private fun view(id: String, name: String, vararg requests: ChatRequest) = ProjectView(id, name, BoardDoc(tasks = listOf(BoardTask("T-01", "Prices of $name", "in_progress")), waiting = emptyList()), requests = requests.toList())

    /** Whatever is asked of it but to choose a project is an error: so also a decision. */
    private class Looked(all: List<ProjectView>) : Phone by noPhone() {
        override val state = MutableStateFlow(UiState(UiState.Stage.Ready, projects = all, link = Link.Live))
        override fun select(project: String?) = state.update { it.copy(selected = project) }
    }

    private var opening by mutableStateOf<Opening?>(null)
    private fun app(phone: Phone): Screen {
        val settings = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        return Screen(Look.Ra) { App(phone, settings, Drafts(), opening = opening) { opening = null } }
    }

    /** Where it stands, also above or below what is seen. */
    private fun Screen.top(text: String) = nodes().firstOrNull { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { text in it.text } }?.positionInRoot?.y

    @Test
    fun thePageGoesToIt() {
        val shop = view("shop", "Shop", *Array(6) { request(it + 1) })
        val state = UiState(UiState.Stage.Ready, projects = listOf(shop), link = Link.Live)
        val desk = Desk(noPhone(), mutableStateMapOf(), MainScope(), {}, { _, _ -> }, {})
        var found = 0
        val s = Screen(Look.Ra) { Box(Modifier.height(600.dp)) { ProjectScreen(shop, state, desk, request(6).id) { found++ } } }
        s.waitFor("it was gone to") { found > 0 }
        // How far the page went down, and how far it can: the sixth of six stands near its end.
        val down = s.nodes().firstNotNullOf { it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) }
        assertTrue(down.value() > down.maxValue() / 2, "${down.value()} of ${down.maxValue()}")
        assertEquals(1, found)
    }

    @Test
    fun aRequestIsShownWhereItStands() {
        val phone = Looked(listOf(view("site", "Landing"), view("shop", "Shop", *Array(6) { request(it + 1) })))
        val s = app(phone)
        opening = Opening("shop", request = request(6).id)
        s.waitFor("the project's page, and the request") { "Prices of Shop" in s.texts() && s.top("~/code/f6") != null }
        assertEquals("shop", phone.state.value.selected)
        assertNull(opening, "once")
        // On the way back is the eye.
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("the eye's page") { "Landing" !in s.texts() && s.texts().any { "6 requests wait for you" in it } }
    }

    /** The app was closed: the notification is tapped before anything was read. */
    @Test
    fun aRequestIsShownWhenItComes() {
        val phone = Looked(emptyList())
        opening = Opening("shop", request = request(6).id)
        val s = app(phone)
        phone.state.update { it.copy(projects = listOf(view("site", "Landing"), view("shop", "Shop"))) }
        s.waitFor("the project's page") { "Prices of Shop" in s.texts() }
        phone.state.update { it.copy(projects = listOf(view("site", "Landing"), view("shop", "Shop", *Array(6) { request(it + 1) }))) }
        s.waitFor("the project's page, and the request") { "Prices of Shop" in s.texts() && s.top("~/code/f6") != null }
    }

    /** Decided meanwhile: its project's page, without it. */
    @Test
    fun oneThatIsGoneLeavesItsProject() {
        val phone = Looked(listOf(view("site", "Landing"), view("shop", "Shop")))
        val s = app(phone)
        opening = Opening("shop", request = request(6).id)
        s.waitFor("the project's page") { "Prices of Shop" in s.texts() }
        assertTrue(s.texts().none { "Approve" in it })
    }
}
