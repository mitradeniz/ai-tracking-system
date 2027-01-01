package com.aitrackingsystem.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Bundle
import android.os.Parcel
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.shared.BigMemory
import com.aitrackingsystem.shared.BoardDoc
import com.aitrackingsystem.shared.ChatRules
import com.aitrackingsystem.shared.Biometry
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.DeviceSigner
import com.aitrackingsystem.shared.Envelope
import com.aitrackingsystem.shared.EnvelopeSigner
import com.aitrackingsystem.shared.FakeVaultHub
import com.aitrackingsystem.shared.FakeVaultService
import com.aitrackingsystem.shared.FillPlace
import com.aitrackingsystem.shared.Filled
import com.aitrackingsystem.shared.FreshKit
import com.aitrackingsystem.shared.Hub
import com.aitrackingsystem.shared.JcaCrypto
import com.aitrackingsystem.shared.KeptAs
import com.aitrackingsystem.shared.KeyGone
import com.aitrackingsystem.shared.Link
import com.aitrackingsystem.shared.LooseKey
import com.aitrackingsystem.shared.NoticeException
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Prefs
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.Protocol
import com.aitrackingsystem.shared.Say
import com.aitrackingsystem.shared.Sealer
import com.aitrackingsystem.shared.SecretKind
import com.aitrackingsystem.shared.StrongView
import com.aitrackingsystem.shared.TakenIn
import com.aitrackingsystem.shared.Typed
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.VaultAble
import com.aitrackingsystem.shared.VaultDraft
import com.aitrackingsystem.shared.VaultFiles
import com.aitrackingsystem.shared.VaultKeys
import com.aitrackingsystem.shared.VaultKits
import com.aitrackingsystem.shared.VaultModel
import com.aitrackingsystem.shared.VaultSecret
import com.aitrackingsystem.shared.VaultSigner
import com.aitrackingsystem.shared.VaultView
import com.aitrackingsystem.shared.FakeMaker
import com.aitrackingsystem.shared.RosterBody
import com.aitrackingsystem.shared.VaultEntry
import com.aitrackingsystem.shared.VaultHub
import com.aitrackingsystem.shared.VaultJoin
import com.aitrackingsystem.shared.VaultOpenKey
import com.aitrackingsystem.shared.deviceCode
import com.aitrackingsystem.shared.deviceId
import com.aitrackingsystem.shared.jwkOf
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.readCsv
import com.aitrackingsystem.shared.recordPayload
import com.aitrackingsystem.shared.signatureText
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SECRET = "Made-up-4711"
private const val MORE = "More: everything else of the vault"

/** The vault's screens on the real engine, with keys that ask nobody and a hub that is not one. Made-up secrets only. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h1800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VaultScreenTest {
    private object Loose : JcaCrypto() {
        override fun encPublicKeyX963() = own.publicX963
        override fun agree(peerX963: ByteArray): ByteArray = looseAgree(own.half, peerX963)
        private val own = looseKey()
    }

    /** Robolectric has none of the memory that the phone gives for this. */
    private class Room(blocks: Int) : BigMemory {
        private val all = Array(blocks) { LongArray(128) }
        override fun read(block: Int, into: LongArray) { all[block].copyInto(into) }
        override fun write(block: Int, from: LongArray) { from.copyInto(all[block]) }
        override fun close() = Unit
    }

    private val everyday = Loose.looseKey()
    private val day = jwkOf(everyday.publicX963)
    private val hub = FakeVaultHub(Loose)
    /** How long ago all of it happens, by the phone's clock (ms). */
    private var ago = 0L
    private val link = Hub("https://hub", "hub", EnvelopeSigner(object : DeviceSigner {
        override val requiresPerson = false
        override fun publicKeyX963() = everyday.publicX963
        override fun sign(data: ByteArray) = Loose.looseSign(everyday.half, data)
    }, Loose), Sealer(Loose, deviceId(day)), hub)
    private var signs: LooseKey? = Loose.looseKey()
    private var able = VaultAble.Ready
    /** How many more signatures the person says yes to; null: to all. */
    @Volatile private var signsLeft: Int? = null
    /** The person does not say yes. */
    @Volatile private var declines = false
    /** How often a finger was asked for to open something. */
    /** What happens while it is asked for. */
    @Volatile private var meanwhile: () -> Unit = {}
    private val fingers = java.util.concurrent.atomic.AtomicInteger()
    private val pages = VaultPages()

    private val model by lazy {
        VaultModel(Loose, day, object : VaultSigner {
            override val vaultJwk get() = signs?.let { jwkOf(it.publicX963) }
            override suspend fun vaultRecord(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope {
                signsLeft?.let { if (it == 0) throw NoticeException(Say.NotConfirmed) else signsLeft = it - 1 }
                val payload = recordPayload(typ, body, now)
                return Envelope(kid = deviceId(vaultJwk!!), payload = payload, sig = signatureText(Loose.looseSign(signs!!.half, (Protocol.RECORD_CONTEXT + payload).encodeToByteArray())))
            }
            override suspend fun vaultEnvelope(typ: String, aud: String, body: JsonObject, now: Long, what: Confirm): Envelope = EnvelopeSigner(object : DeviceSigner {
                override val requiresPerson = false
                override fun publicKeyX963() = signs!!.publicX963
                override fun sign(data: ByteArray) = Loose.looseSign(signs!!.half, data)
            }, Loose).sign(typ, aud, body, now)
        }, object : VaultKeys {
            private var open: LooseKey? = null
            private var release: LooseKey? = null
            override val soft = false
            override fun able() = able
            override fun openX963() = open?.publicX963
            override fun releaseX963() = release?.publicX963
            override fun make(by: String) { open = Loose.looseKey(); release = Loose.looseKey() }
            override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray = if (fingers.incrementAndGet() > 0 && declines) throw NoticeException(Say.NotConfirmed) else meanwhile().let { Loose.looseAgree((open ?: throw KeyGone()).half, peerX963) }
            override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (ByteArray) -> ByteArray): ByteArray = FakeVaultService.release(Loose, open ?: throw KeyGone(), release!!, peerX963, payload)
            override fun forget() { open = null; release = null }
        }, object : VaultFiles {
            private val map = ConcurrentHashMap<String, String>()
            override fun read(name: String) = map[name]
            override fun write(name: String, text: String) { map[name] = text }
            override fun add(name: String, line: String) { map.merge(name, line + "\n") { a, b -> a + b } }
            override fun delete(name: String) { map.remove(name) }
            override fun names() = map.keys.toList()
            override fun clear() = map.clear()
        }, { link }, { "https://hub.example.com" }, Dispatchers.Default, VaultKits(Loose, Sealer(Loose, deviceId(day)), Dispatchers.Default, listOf(64 * 1024)) { Room(it) }, clock = { nowMillis() - ago })
    }

    @AfterTest
    fun end() = runBlocking { model.close() }

    private var left = false
    /** What the phone can do about filling in; null, as on an iPhone. */
    private var filler: Filler? = null
    private fun screen(look: Look = Look.Holo, large: Boolean = false) = Screen(look) {
        val here = @Composable { VaultScreen(model, pages, UiState(stage = UiState.Stage.Ready), {}, filler) { left = true } }
        val c = Look.current.colors
        CompositionLocalProvider(LocalContentColor provides c.text, LocalTextStyle provides LocalTextStyle.current.copy(fontSize = 15.sp, lineHeight = 1.4.em)) {
            Box(Modifier.fillMaxSize().background(c.bg)) { if (large) Large(here) else here() }
        }
    }

    /** Drawn for once. What is new on a page whose size stays gets its place only then. */
    private fun Screen.drawn(): Bitmap = activity.window.decorView.let { v -> Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888).also { v.draw(Canvas(it)) } }

    /** To be looked at: AITRACK_SHOTS names a folder for the pictures. */
    private fun Screen.shot(name: String) {
        val to = System.getenv("AITRACK_SHOTS") ?: return
        val b = drawn()
        File(to, "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun Screen.write(field: String, text: String) = nodes().last { SemanticsActions.SetText in it.config && field in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }.config[SemanticsActions.SetText].action!!(AnnotatedString(text))
    /** The uppermost of several that are called the same. */
    private fun Screen.touchFirst(name: String) {
        fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)
        nodes().first { n -> SemanticsActions.OnClick in n.config && under(n).any { u -> u.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == name } } }.config[SemanticsActions.OnClick].action!!.invoke().let(::assertTrue)
    }

    /** A yes is only taken when nothing on the screen changed for a moment. */
    private fun Screen.yes(name: String) {
        waitFor("$name can be pressed") { SemanticsProperties.Disabled !in button(name).config }
        touch(name)
    }

    /** One of the choices, and not the item of the same name in the list under them. */
    private fun Screen.pick(name: String) {
        fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)
        nodes().first { n -> SemanticsProperties.Selected in n.config && under(n).any { u -> u.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == name } } }.config[SemanticsActions.OnClick].action!!.invoke().let(::assertTrue)
    }

    /** With "declines": the vault asked for the finger by itself, was told no, and is locked. From then on it is a yes. */
    private fun Screen.saidNo() {
        waitFor("the button to unlock") { !model.view.value.busy && "Unlock" in texts() && SemanticsProperties.Disabled !in button("Unlock").config }
        declines = false
    }

    private fun Screen.await(text: String) = waitFor(text) { text in texts() }

    /** Set up and tried, with one item in it. */
    private fun ready() = runBlocking {
        assertTrue(model.setUp())
        val kit = assertNotNull(model.view.value.fresh)
        model.kitSaved()
        assertTrue(model.tryKit(kit.text, kit.words, "Trial"), "${model.view.value.problem}")
        assertTrue(model.save(VaultDraft(null, null, "Example shop", "me@example.com", listOf("https://shop.example.com"), listOf("home"), mapOf(SecretKind.Password to VaultSecret(SECRET), SecretKind.Code to VaultSecret("JBSWY3DPEHPK3PXP", 6, 30)))))
        assertTrue(model.save(VaultDraft(null, null, "A second one", "", emptyList(), emptyList(), mapOf(SecretKind.Note to VaultSecret("made-up note")))))
        withTimeout(10_000) { model.view.first { it.stage == VaultView.Stage.Ready } }
    }

    @Test
    fun fromNothingToTheFirstPassword() {
        val s = screen()
        s.await("Set up a vault")
        assertTrue(s.texts().any { "put no real password in here" in it })
        s.shot("begin")
        s.touch("Set up a vault")
        s.await("Six words")
        val kit = assertNotNull(model.view.value.fresh)
        kit.words.forEachIndexed { i, w -> assertTrue("${i + 1}. $w" in s.texts()) }
        // Not before the words are written down and the page is kept.
        assertTrue(SemanticsProperties.Disabled in s.button("Try the recovery now").config)
        s.touch("I wrote the words down")
        assertTrue(SemanticsProperties.Disabled in s.button("Try the recovery now").config)
        s.shot("words")
        model.kitSaved()
        s.await("Try it")
        assertFalse("Add" in s.says(), "nothing can be added before the recovery was tried")
        pages.kitText = "Printed:\n${kit.text}"
        s.write("The six words", kit.words.reversed().joinToString(" "))
        s.waitFor("the page") { "The page is open." in s.texts() }
        s.shot("try")
        s.touch("Try it")
        s.waitFor("the refusal") { s.texts().any { "does not open with these words" in it } }
        s.write("The six words", kit.words.joinToString("\n") { it.uppercase() })
        s.waitFor("the new words, and no more work") { !model.view.value.busy && s.nodes().any { kit.words.first().uppercase() in (it.config.getOrNull(SemanticsProperties.EditableText)?.text ?: "") } }
        s.touch("Try it")
        s.waitFor("the list") { "Add" in s.says() }
        assertEquals("", pages.kitWords)
        assertEquals(null, pages.kitText)

        s.touch("Add")
        s.await("New item")
        assertTrue(SemanticsProperties.Disabled in s.button("Save").config, "it needs a name")
        s.write("Name", "Example shop")
        s.touch("Make a password")
        s.waitFor("a password") { pages.form!!.secrets[SecretKind.Password]?.length == 20 }
        val made = pages.form!!.secrets[SecretKind.Password]!!
        s.write("Secret of the one-time code", "no code")
        s.waitFor("the refusal") { s.texts().any { "is no secret for a one-time code" in it } }
        assertTrue(SemanticsProperties.Disabled in s.button("Save").config)
        s.write("Secret of the one-time code", "JBSW Y3DP EHPK 3PXP")
        s.waitFor("the word about both in one place") { s.texts().any { it.startsWith("Password and code in one place") } }
        s.shot("form")
        s.touch("Save")
        s.await("Example shop")
        s.touch("Example shop")
        s.await("Personal: no chat sees it or knows that it is there.")
        assertFalse(s.texts().any { made in it })
        s.touchFirst("Show")
        s.await(made)
        s.shot("item")
        s.touch("Hide")
        s.waitFor("hidden") { s.texts().none { made in it } }
    }

    /** From the bar the vault is one touch away from everywhere; it is kept from pictures and locked as it was behind its own button. */
    @Test
    fun fromTheBarItIsKeptFromPicturesAndStaysLocked() {
        ready()
        val phone = object : Phone by noPhone() {
            override val state = MutableStateFlow(UiState(UiState.Stage.Ready, link = Link.Live, projects = listOf(ProjectView("site", "Landing", BoardDoc(waiting = emptyList()), on = true))))
            override val vault get() = model
            override fun select(project: String?) = state.update { it.copy(selected = project) }
            override suspend fun watchPresence() = Unit
        }
        val kept = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        val s = Screen(Look.Ra) { App(phone, kept, Drafts()) }
        fun secure() = s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        fun at(place: String) = s.nodes().any { n -> n.config.getOrNull(SemanticsProperties.Selected) == true && n.config.getOrNull(SemanticsProperties.Role) == Role.Tab && (listOf(n) + n.children).any { c -> c.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == place } || place in c.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() } }
        fun go(place: String) { s.touch(place); s.waitFor(place) { at(place) } }
        val others = listOf("Eye: what waits for you", "Projects", "Manager", "Settings")
        s.waitFor("the eye") { at(others[0]) }
        for (other in others) {
            go(other)
            s.draw()
            s.waitFor("$other can be pictured, as before") { !secure() }
            go("Vault")
            s.await("Example shop")
            assertTrue(secure(), "the vault, from $other: a picture of it can be taken")
            assertTrue("Back" !in s.texts(), "from the bar there is nothing to go back to but the eye")
            s.shot("bar-vault")
            // Locked while the person is elsewhere: nothing of it is there when they come again.
            go(other)
            s.draw()
            s.waitFor("$other can be pictured") { !secure() }
            assertTrue(s.texts().none { "Example shop" in it }, "$other: ${s.texts()}")
            model.lock()
            declines = true
            go("Vault")
            s.saidNo()
            assertTrue(secure(), "the locked vault")
            assertTrue(s.texts().none { "Example shop" in it || "me@example.com" in it }, "${s.texts()}")
            s.touch("Unlock")
            s.await("Example shop")
            s.activity.onBackPressedDispatcher.onBackPressed()
            s.waitFor("the eye") { at(others[0]) }
            s.draw()
            s.waitFor("the eye can be pictured again") { !secure() }
        }
        // Its own pages go back to its list first, and then to the eye.
        go("Vault")
        s.touch("Example shop")
        s.await("Edit")
        assertTrue(secure())
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("the list") { "A second one" in s.texts() && at("Vault") }
        s.activity.onBackPressedDispatcher.onBackPressed()
        s.waitFor("the eye") { at(others[0]) }
    }

    private val copyShop = "Copy the password: Example shop"
    private val clips get() = org.robolectric.RuntimeEnvironment.getApplication().getSystemService(android.content.ClipboardManager::class.java)
    private fun clip() = clips.primaryClip?.getItemAt(0)?.text?.toString()

    /** The finger for the vault by itself, one touch, the finger for the one password: and it is nowhere on the screen. */
    @Test
    fun aPasswordIsCopiedFromTheListWithOneTouch() {
        ready()
        model.lock()
        fingers.set(0)
        val s = screen()
        s.waitFor("open without a touch") { copyShop in s.says() }
        assertEquals(1, fingers.get())
        s.touch(copyShop)
        s.waitFor("copied") { s.texts().any { it == "Copied: Example shop. It leaves the clipboard in 30 seconds." } }
        assertEquals(2, fingers.get())
        assertEquals(SECRET, clip())
        assertTrue(s.nodes().none { n -> n.config.toString().contains(SECRET) }, "it is shown or read out")
        assertEquals(null, model.view.value.shown)
        // Marked, so that the system does not show it either, and the page cannot be pictured, its menu neither.
        assertTrue(clips.primaryClipDescription!!.extras.getBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE))
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("copied")
        s.touch(MORE)
        for (v in android.view.inspector.WindowInspector.getGlobalWindowViews()) (v.layoutParams as? WindowManager.LayoutParams)?.let { assertTrue(it.flags and WindowManager.LayoutParams.FLAG_SECURE != 0, "a window without protection: $it") }
        s.shot("more")
        s.touch("Cancel")
        // Gone after half a minute, and the word about it.
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(CLIP_MS))
        assertEquals(null, clip())
        s.waitFor("no word of it any more") { s.texts().none { it.startsWith("Copied") } }
    }

    @Test
    fun aNoCopiesNothingAndIsNotAskedAgain() {
        ready()
        model.lock()
        clips.clearPrimaryClip()
        declines = true
        fingers.set(0)
        val s = screen()
        s.waitFor("asked") { fingers.get() == 1 && !model.view.value.busy }
        s.await("Unlock")
        val idle = { org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(5)) }
        idle()
        assertEquals(1, fingers.get(), "after a no the button is there, and no other question")
        assertTrue(s.texts().none { it.startsWith("Not confirmed") || "Example shop" in it })
        // The dialog of the finger only pauses the app; whoever left it and comes back is asked.
        val life = s.activity.lifecycle as androidx.lifecycle.LifecycleRegistry
        life.currentState = androidx.lifecycle.Lifecycle.State.STARTED
        life.currentState = androidx.lifecycle.Lifecycle.State.RESUMED
        idle()
        assertEquals(1, fingers.get())
        declines = false
        life.currentState = androidx.lifecycle.Lifecycle.State.CREATED
        life.currentState = androidx.lifecycle.Lifecycle.State.RESUMED
        s.waitFor("open again") { copyShop in s.says() }
        assertEquals(2, fingers.get())

        declines = true
        s.touch(copyShop)
        s.waitFor("the no is said") { s.texts().any { it.startsWith("Not confirmed") } }
        assertEquals(3, fingers.get())
        assertEquals(null, clip())
        assertTrue(s.texts().none { it.startsWith("Copied") || it == "Recently used" })
        // Locked while the finger is asked for: nothing, either.
        declines = false
        meanwhile = { model.lock() }
        s.touch(copyShop)
        s.await("Unlock")
        idle()
        assertEquals(null, clip())
    }

    /** With a page that waits to be tried, or a file that was picked, the page itself asks for the finger when it needs it. */
    @Test
    fun theFingerIsNotAskedForWhereNothingIsToBeUnlocked() {
        val s = screen()
        s.await("Set up a vault")
        assertEquals(0, fingers.get())
        ready()
        model.lock()
        fingers.set(0)
        pages.page = VaultPages.Page.Take
        screen().run { await("Choose the CSV file") }
        assertEquals(0, fingers.get())
    }

    /** The search is below the list and the last used above it; neither is there while it is locked. */
    @Test
    @Config(qualifiers = "en-w390dp-h700dp-mdpi")
    fun theLastUsedStandAboveAndTheSearchBelow() {
        ready()
        runBlocking { for (n in 1..12) add("Site $n", "site$n.example.com") }
        val s = screen()
        s.waitFor("the list") { copyShop in s.says() }
        assertTrue("Recently used" !in s.texts())
        // A note is not copied from here.
        assertTrue(s.says().none { it.startsWith("Copy") && "A second one" in it })
        fun place(what: String) = s.nodes().first { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == what } }.boundsInRoot
        val search = s.field().boundsInRoot
        assertTrue(search.bottom <= 700 && search.top > 600, "$search")
        s.touch(copyShop)
        s.await("Recently used")
        assertEquals(2, s.texts().count { it == "Example shop" })
        s.drawn()
        val order = listOf("Recently used", "Example shop", "All · 15").map { place(it).top }
        assertEquals(order.filter { it > 0 }.sorted().distinct(), order, "$order")
        s.shot("recent")
        s.write("site 7")
        s.waitFor("only what is searched for") { "Site 7" in s.texts() && "Site 8" !in s.texts() && "Recently used" !in s.texts() }
        s.drawn()
        assertTrue(place("Site 7").let { it.top > 0 && it.bottom < 300 }, "at the top, over the keyboard: ${place("Site 7")}")
        s.touch("Lock")
        s.await("Unlock")
        assertTrue(s.texts().none { it == "Recently used" || "shop" in it || "Site" in it }, "${s.texts()}")
        assertEquals("", pages.typed)
    }

    @Test
    fun whatIsLockedIsNotOnTheScreenNorInWhatTheSystemSaves() {
        ready()
        val s = screen()
        s.await("Example shop")
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("list")
        s.write("Search the vault", "exam")
        s.waitFor("only what is searched for") { "A second one" !in s.texts() }
        s.touch("Example shop")
        s.await("Edit")
        s.touch("Edit")
        s.await("Saved. It stays as it is.")
        s.touchFirst("Change")
        s.waitFor("the field") { s.nodes().any { SemanticsActions.SetText in it.config && "Password" in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() } }
        s.write("Password", SECRET)
        s.waitFor("what is typed") { pages.form!!.secrets[SecretKind.Password] == SECRET }
        val saved = Bundle().also { s.activity.onSaveInstanceStateForTest(it) }
        val bytes = Parcel.obtain().run { writeBundle(saved); marshall().also { recycle() } }
        for (charset in listOf(Charsets.UTF_8, Charsets.UTF_16LE)) for (word in listOf(SECRET, "Example shop", "me@example.com")) assertFalse(word in String(bytes, charset), "$word is in what the system saves")
        model.lock()
        s.await("Unlock")
        assertTrue(s.texts().none { SECRET in it || "Example shop" in it })
        s.shot("locked")
        // Unlocked again: what was begun is still there.
        s.touch("Unlock")
        s.await("Save")
        assertEquals(SECRET, pages.form!!.secrets[SecretKind.Password])
        // Not after a longer while.
        val now = System.currentTimeMillis()
        pages.aged(now + 4 * 60_000)
        assertEquals(SECRET, pages.form!!.secrets[SecretKind.Password])
        pages.aged(now + 6 * 60_000)
        assertEquals(null, pages.form)
        assertEquals(VaultPages.Page.List, pages.page)
    }

    /** Another phone, of which only its keys are there: what it signs is made here. */
    private class Other(val maker: FakeMaker? = null) {
        val strong = Loose.looseKey()
        val jwk = jwkOf(strong.publicX963)
        private val more = List(3) { jwkOf(Loose.looseKey().publicX963) }

        fun signed(typ: String, body: JsonObject): Envelope = recordPayload(typ, body, nowMillis()).let { Envelope(kid = deviceId(jwk), payload = it, sig = signatureText(Loose.looseSign(strong.half, (Protocol.RECORD_CONTEXT + it).encodeToByteArray()))) }
        val join = signed("vault.join", Json.encodeToJsonElement(VaultJoin.serializer(), VaultJoin(1, "phone", jwk, VaultOpenKey("p256", more[0]), more[1], more[2], maker?.proof(jwk, more[0], more[2]))).jsonObject)
    }

    @Test
    fun anotherPhoneIsLetInByItsCode() {
        ready()
        val s = screen()
        s.await("Example shop")
        s.touch(MORE)
        s.touch("Phones and recovery")
        s.await("Let another phone in")
        s.touch("Let another phone in")
        s.await("Find the phone")
        assertTrue(SemanticsProperties.Disabled in s.button("Find the phone").config)
        assertFalse(s.texts().any { it.startsWith("2.") }, "nobody was let in yet")
        // An emulator, or something made up: there is nothing to say yes to.
        val bad = Other(FakeMaker())
        hub.joins += bad.join
        s.write("Code that the new phone shows", hub.reader.code(bad.join))
        s.yes("Find the phone")
        s.waitFor("the refusal") { s.texts().any { it.startsWith("This phone was not let in") } }
        assertFalse("Let it in" in s.texts())
        s.shot("phone-refused")
        // One that proves nothing, as an iPhone: only when the person says what it is.
        val other = Other()
        hub.joins += other.join
        s.write("Code that the new phone shows", hub.reader.code(other.join).lowercase().replace("-", " "))
        s.yes("Find the phone")
        s.await("Let it in")
        assertTrue(s.texts().any { "does not prove where its keys are" in it })
        assertTrue(SemanticsProperties.Disabled in s.button("Let it in").config)
        s.shot("phone-found")
        s.touch("It is an iPhone, it is mine, and I read the code on it myself")
        s.yes("Let it in")
        s.waitFor("two phones") { model.view.value.phones.size == 2 && "Find the phone" in s.texts() }
        assertEquals(VaultView.Stage.Ready, model.view.value.stage)
        assertNotNull(model.view.value.tried, "the page from before still counts")
        s.waitFor("the code for the new phone") { model.view.value.let!!.code in s.texts() }
        assertEquals(other.join.kid, model.view.value.let!!.kid)
        s.shot("phone-code")
        s.touch("Vault")
        s.waitFor("the list of phones") { "Phones in the vault" in s.texts() }
        s.shot("phones")
    }

    @Test
    fun thisPhoneAsksToComeIn() {
        val s = screen()
        s.await("My vault is on another phone")
        s.touch("My vault is on another phone")
        s.await("Show the code")
        s.shot("join")
        s.touch("Show the code")
        s.await("Come in")
        val code = model.view.value.asked!!.code
        assertTrue(code in s.texts())
        assertEquals(code, hub.reader.code(hub.joins.single()))
        s.shot("join-code")
        s.write("Code that your other phone shows", "0000-1111-2222-3333")
        s.yes("Come in")
        s.waitFor("not yet") { s.texts().any { it.startsWith("The other phone has not let this one in yet") } }
        s.touch("Do not come in")
        s.await("Set up a vault")
        assertEquals(null, model.view.value.asked)
    }

    @Test
    fun twoListsAreShownAndJoined() {
        ready()
        val other = Other()
        hub.joins += other.join
        runBlocking {
            assertTrue(model.findPhone(hub.reader.code(other.join)))
            assertTrue(model.letPhoneIn(), "${model.view.value.problem}")
            withTimeout(10_000) { model.view.first { it.waiting == 0 && it.unclosed == 0 && it.hub == VaultHub.Same } }
            // The hub goes back to before, and there the other phone signs something else.
            val before = hub.vaults.toMap()
            assertTrue(model.newKit())
            model.kitSaved()
            assertTrue(model.save(VaultDraft(null, null, "x", "", emptyList(), emptyList(), emptyMap())).not())
            model.look()
            withTimeout(10_000) { model.view.first { it.waiting == 0 && it.hub == VaultHub.Same } }
            hub.vaults.clear()
            hub.vaults.putAll(before)
            val was = hub.vaults.values.single().book.newest
            val b = was.body
            val next = b.copy(
                n = b.n + 1, vault = was.vault, prev = was.hash, members = b.members.map { if (it.role == "kit") it.copy(tried = it.tried!! + 1) else it },
                list = b.list.copy(grants = emptyList()), sweep = b.sweep.copy(grants = emptyList()),
            )
            hub.vaults.values.single().book.take(other.signed("vault.roster", Json.encodeToJsonElement(RosterBody.serializer(), next).jsonObject), nowMillis()).let { assertEquals(null, it) }
        }
        val s = screen()
        s.await("Join the lists")
        assertTrue(s.texts().any { it.startsWith("The recovery page is not in both lists") })
        s.shot("split")
        s.touch("Join the lists")
        s.await("Yes, join them")
        s.shot("split-sure")
        s.yes("Yes, join them")
        s.waitFor("joined") { model.view.value.stage == VaultView.Stage.Setup && model.view.value.phones.size == 2 && !model.view.value.busy }
        assertEquals(3, model.view.value.count)
        s.waitFor("no second list any more") { "Join the lists" !in s.texts() }
        s.shot("joined")
    }

    @Test
    fun whatIsClosedAnewIsCountedAsThePersonIsAsked() = closedAnew("Who is in the vault has changed.", "Items: 2", "Close anew and send", "there is nothing to send.", "Clear what waits", "Waiting to go to the hub")

    @Test
    @Config(qualifiers = "tr-w390dp-h1800dp-mdpi")
    fun whatIsClosedAnewIsCountedInTurkish() = closedAnew("Kasadaki telefonlar değişti.", "Kayıt: 2", "Yeniden kapat ve gönder", "gönderilecek bir şey kalmadı.", "Bekleyenleri temizle", "Hub'a gitmeyi bekleyen")

    private fun closedAnew(why: String, items: String, send: String, nothing: String, clear: String, waits: String) {
        ready()
        suspend fun save(title: String, item: VaultEntry? = null) = assertTrue(model.save(VaultDraft(item?.item, item?.sides?.single()?.ver, title, "", emptyList(), emptyList(), mapOf(SecretKind.Password to VaultSecret(SECRET)))), "${model.view.value.problem}")
        fun entry(title: String) = model.view.value.items.single { it.text.title == title }
        suspend fun gone(title: String) = entry(title).let { assertTrue(model.delete(it.item, it.sides.map { v -> v.ver }), "${model.view.value.problem}") }
        val other = Other()
        hub.joins += other.join
        runBlocking {
            assertTrue(model.findPhone(hub.reader.code(other.join)))
            assertTrue(model.letPhoneIn(), "${model.view.value.problem}")
            withTimeout(10_000) { model.view.first { it.waiting == 0 && it.unclosed == 0 && it.hub == VaultHub.Same } }
            hub.down = true
            save("Before")
            // Meanwhile the other phone changes who is in, or what they have.
            val book = hub.vaults.values.single().book
            val next = book.newest.body.let { b -> b.copy(n = b.n + 1, vault = book.newest.vault, prev = book.newest.hash, members = b.members.map { if (it.role == "kit") it.copy(tried = it.tried!! + 1) else it }, list = b.list.copy(grants = emptyList()), sweep = b.sweep.copy(grants = emptyList())) }
            assertEquals(null, book.take(other.signed("vault.roster", Json.encodeToJsonElement(RosterBody.serializer(), next).jsonObject), nowMillis()))
            hub.down = false
            model.look()
            withTimeout(10_000) { model.view.first { it.again } }
            save("After")
            save("After 2", entry("After"))
            save("Gone")
            gone("Gone")
        }
        val s = screen()
        s.await(send)
        assertEquals("$why|$items", s.texts().single { it.startsWith(why) }.let { it.substringBefore(". ") + ".|" + it.substringAfterLast(". ") })
        assertTrue(model.view.value.waiting == 5 && s.texts().none { it.startsWith(waits) }, "one number for one thing: ${s.texts()}")
        s.fits(390)
        s.shot("anew-${java.util.Locale.getDefault().language}")
        runBlocking { gone("Before"); gone("After 2") }
        s.await(clear)
        assertTrue(s.texts().single { it.startsWith(why) }.endsWith(nothing), "${s.texts()}")
        assertTrue(send !in s.texts())
        s.touch(clear)
        s.waitFor("nothing waits") { !model.view.value.again && model.view.value.waiting == 0 && clear !in s.texts() }
    }

    /** Nobody unlocks for it: the words are typed before there is a vault here. */
    @Test
    fun aPageAndItsWordsDoNotWaitForEver() {
        pages.touched(1)
        pages.page = VaultPages.Page.Kit
        pages.kitText = "a page"
        pages.kitWords = "some words"
        pages.aged(1 + 6 * 60_000)
        assertFalse(pages.holds)
        assertEquals("", pages.kitWords)
        assertEquals(VaultPages.Page.List, pages.page)
    }

    /** The app was ended before it could empty the clipboard: it does so when it is in front again, and only with what it copied itself. */
    @Test
    fun aCopiedPasswordGoesWhenTheAppIsBack() {
        val app = org.robolectric.RuntimeEnvironment.getApplication()
        val clips = app.getSystemService(android.content.ClipboardManager::class.java)
        SecretClip.copy(app, SECRET)
        SecretClip.look(app)
        assertEquals(SECRET, clips.primaryClip!!.getItemAt(0).text.toString())
        SecretClip.look(app, System.currentTimeMillis() + 10 * 60_000)
        assertEquals(null, clips.primaryClip)
        clips.setPrimaryClip(android.content.ClipData.newPlainText("note", "something else"))
        SecretClip.look(app, System.currentTimeMillis() + 10 * 60_000)
        assertEquals("something else", clips.primaryClip!!.getItemAt(0).text.toString())
    }

    /** Half a year after the page was tried last it is to be tried again; the vault works meanwhile. */
    @Test
    fun aPageThatWasNotTriedForLongIsToBeTriedAgain() {
        ago = 183 * 24 * 3_600_000L
        ready()
        val s = screen()
        s.waitFor("the reminder") { s.texts().any { it.startsWith("You tried the recovery page last on") } }
        assertTrue(SemanticsProperties.Disabled !in s.button("Add").config)
        s.shot("due")
        s.touch("Try it again")
        s.await("The six words")
    }

    @Test
    fun aPageThatWasTriedIsNotAskedForAgain() {
        ago = 180 * 24 * 3_600_000L
        ready()
        val s = screen()
        s.waitFor("the list") { "Add" in s.says() }
        assertTrue(s.texts().none { it.startsWith("You tried the recovery page last on") })
    }

    /** The hub took a recovery and its answer got lost: the page and words that go on with it. */
    private fun unfinished(): FreshKit {
        ready()
        assertTrue(runBlocking { model.newKit() })
        val kit = assertNotNull(model.view.value.fresh)
        model.kitSaved()
        runBlocking {
            assertTrue(model.remove())
            signs = Loose.looseKey()
            assertTrue(model.openKit(kit.text, kit.words), "${model.view.value.problem}")
            hub.loses = { it.endsWith("/rosters") }
            assertFalse(model.recover(model.view.value.found!!.phones.map { it.kid }.toSet()))
            hub.loses = { false }
            model.dropKit()
            model.dismissProblem()
        }
        return kit
    }

    /** "Set up a vault" says why it does not, and leads to the page. */
    @Test
    fun aRecoveryThatWasNotFinishedLeadsToThePage() {
        unfinished()
        val s = screen()
        s.waitFor("says that it was not finished") { s.texts().any { it.startsWith("A recovery on this phone was not finished") } }
        s.shot("unsure")
        s.touch("Set up a vault")
        s.waitFor("why not") { s.texts().any { it.startsWith("No new vault was set up: this phone is already in one") } && "The six words" in s.texts() }
        s.shot("there")
        assertEquals(VaultPages.Page.Kit, pages.page)
    }

    /** The settings with this vault; what was pressed there stands in "went". */
    private val went = java.util.concurrent.CopyOnWriteArrayList<String>()
    private fun settings(state: UiState = UiState(stage = UiState.Stage.Ready, link = Link.Live, name = "Phone"), vault: VaultModel? = model, large: Boolean = false, told: Boolean = true): Screen {
        val phone = java.lang.reflect.Proxy.newProxyInstance(Phone::class.java.classLoader, arrayOf(Phone::class.java)) { self, m, args ->
            when (m.name) { "getVault" -> vault; "leave" -> (told || args[0] == true).also { went += if (args[0] == true) "removed here" else "removed" }; "watchPresence" -> Unit; "equals" -> self === args[0]; "hashCode" -> 1; "toString" -> "a phone"; else -> error(m.name) }
        } as Phone
        val kept = Settings(object : Prefs {
            override fun get(key: String): String? = null
            override fun set(key: String, value: String?) = Unit
        })
        var at by mutableStateOf(Place.Settings)
        return Screen(Look.Holo) {
            val here = @Composable {
                when (at) {
                    Place.Remove -> RemoveScreen(state, phone, { went += "to the vault" }, { went += "left" }, "Settings") { at = Place.Settings }
                    Place.Strong -> StrongScreen(state.strong!!, state, phone, "Settings") { at = Place.Settings }
                    else -> SettingsScreen(state, phone, kept, onLeft = { went += "left" }, alerts = null, keys = null, go = { at = it }, vault = { went += "to the vault" }) {}
                }
            }
            Box(Modifier.fillMaxSize().background(Look.current.colors.bg)) { if (large) Large(here) else here() }
        }
    }
    private fun Screen.off(name: String) = SemanticsProperties.Disabled in button(name).config

    @Test
    fun withoutAVaultTakingThePhoneOutIsAskedAsBefore() {
        runBlocking { withTimeout(10_000) { model.view.first { it.stage == VaultView.Stage.None } } }
        val (none, empty) = listOf(null, model).map { v -> settings(vault = v).run { touch("Remove this phone"); await("Yes, remove it"); assertFalse(off("Yes, remove it")); texts() } }
        assertEquals(none, empty)
        assertTrue(none.none { "vault" in it.lowercase() }, "$none")
    }

    @Test
    fun takingThePhoneOutSaysThatItsVaultGoesAndHowItComesBack() {
        ready()
        val s = settings()
        s.touch("Remove this phone")
        s.waitFor("what goes") { s.texts().any { it.startsWith("The vault goes from this phone too, with its keys. To get it back you need its recovery page and the words.") } }
        s.shot("loss-copy")
        assertTrue("Finish the recovery" !in s.texts())
        s.touch("Yes, remove it")
        s.waitFor("gone") { "left" in went }
        assertEquals(listOf("removed", "left"), went.toList())
    }

    @Test
    fun aPageThatWasNotTriedIsToBeTriedFirst() {
        ready()
        assertTrue(runBlocking { model.newKit() })
        model.kitSaved()
        val s = settings()
        s.touch("Remove this phone")
        s.waitFor("what goes") { s.texts().any { it.endsWith("If you do not have that page, the keys on this phone may be the only ones. Try it first, or make a new one.") } }
        s.shot("loss-untried")
        assertTrue(s.off("Yes, remove it"))
        s.touch("Try the recovery page")
        assertEquals(listOf("to the vault"), went.toList())
        // Where the hub does not take the phone, neither can be done.
        settings(UiState(stage = UiState.Stage.Ready, link = Link.Refused, name = "Phone")).run {
            touch("Remove this phone")
            waitFor("another phone") { texts().any { it.endsWith("Delete nothing before the page and the words opened the vault on another phone.") } }
            assertTrue("Try the recovery page" !in texts())
        }
    }

    /** These may be the only keys: it is said, the way to finish it is there, and only who knows it takes the phone out. */
    @Test
    fun anUnfinishedRecoveryIsFinishedBeforeThePhoneIsTakenOut() {
        val kit = unfinished()
        val s = settings()
        s.touch("Remove this phone")
        s.waitFor("the warning") { s.texts().any { it.startsWith("A recovery of the vault on this phone was not finished. The keys on this phone may be the only ones") && it.endsWith("Finish the recovery first, with the same page and the same words.") } }
        s.shot("loss-only")
        assertTrue(s.off("Yes, remove it"))
        s.touch("Finish the recovery")
        assertEquals(listOf("to the vault"), went.toList())
        // Whoever goes back keeps the keys, and the same page opens the vault.
        s.touch("Cancel")
        s.waitFor("closed") { "Yes, remove it" !in s.texts() }
        assertTrue(model.view.value.unsure)
        runBlocking {
            assertTrue(model.openKit(kit.text, kit.words), "${model.view.value.problem}")
            assertTrue(model.recover(emptySet()), "${model.view.value.problem}")
        }
        assertFalse(model.view.value.unsure)
        assertTrue(model.view.value.items.any { it.text.title == "Example shop" })
    }

    @Test
    fun whoKnowsItTakesThePhoneOutAllTheSame() {
        unfinished()
        val s = settings()
        s.touch("Remove this phone")
        s.await("Yes, remove it")
        s.touch("I know that nobody may be able to open the vault again.")
        s.waitFor("free") { !s.off("Yes, remove it") }
        s.touch("Yes, remove it")
        s.waitFor("gone") { "left" in went }
    }

    /** The hub could not be told: before the phone is deleted here alone, the same stands there. */
    @Test
    fun theWarningStaysWhenTheHubCannotBeTold() {
        unfinished()
        val s = settings(told = false)
        s.touch("Remove this phone")
        s.await("Yes, remove it")
        s.touch("I know that nobody may be able to open the vault again.")
        s.waitFor("free") { !s.off("Yes, remove it") }
        s.touch("Yes, remove it")
        s.waitFor("not told") { "Yes, remove it" !in s.texts() && "Cancel" in s.texts() }
        assertEquals(listOf("removed"), went.toList())
        assertTrue(s.texts().any { "The keys on this phone may be the only ones" in it })
        assertTrue("Finish the recovery" in s.texts())
        assertTrue(model.view.value.unsure)
    }

    /** The hub took the phone out: the recovery cannot be finished on it, so it does not lead there. */
    @Test
    fun onAPhoneThatTheHubRefusesItSaysToTryThePageElsewhereFirst() {
        unfinished()
        val s = settings(UiState(stage = UiState.Stage.Ready, link = Link.Refused, name = "Phone"))
        s.touch("Remove this phone")
        s.waitFor("the warning") { s.texts().any { "Delete nothing before the page and the words opened the vault on another phone." in it } }
        s.shot("loss-refused")
        assertTrue("Finish the recovery" !in s.texts())
        assertTrue(s.off("Yes, remove it"))
    }

    /** The key that signs is half of what opens it: turning that off alone does the same. */
    @Test
    fun turningTheSigningKeyOffSaysWhatItDoesToTheVault() {
        val on = UiState(stage = UiState.Stage.Ready, link = Link.Live, name = "Phone", strong = StrongView(StrongView.Stage.On, Biometry.Ready))
        ready()
        settings(on).run {
            touch("Fingerprint key")
            touch("Turn off the fingerprint key")
            waitFor("the vault") { texts().any { "Without this key the vault on this phone does not open any more." in it } }
        }
    }

    @Test
    fun turningTheSigningKeyOffDuringAnUnfinishedRecoveryWarns() {
        unfinished()
        settings(UiState(stage = UiState.Stage.Ready, link = Link.Live, name = "Phone", strong = StrongView(StrongView.Stage.On, Biometry.Ready))).run {
            touch("Fingerprint key")
            touch("Turn off the fingerprint key")
            waitFor("the warning") { texts().any { "The keys on this phone may be the only ones" in it } }
        }
    }

    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun theWarningFitsInTurkishAndLarge() {
        unfinished()
        val s = settings(large = true)
        s.touch("Bu telefonu kaldır")
        s.waitFor("the warning") { s.texts().any { it.startsWith("Bu telefonda kasanın kurtarması yarım kaldı.") } }
        s.shot("loss-tr-large")
        assertTrue("Kurtarmayı bitir" in s.texts())
    }

    /** Another phone may have made it: this one is not kept from its passwords meanwhile. */
    @Test
    fun withANewPageThatWasNotTriedOnlyLookingIsPossible() {
        ready()
        assertTrue(runBlocking { model.newKit() })
        val s = screen()
        s.await("Six words")
        val kit = assertNotNull(model.view.value.fresh)
        model.kitSaved()
        s.await("Try the recovery page")
        assertTrue(SemanticsProperties.Disabled in s.button("Add").config)
        s.shot("untried")
        s.touch("Example shop")
        s.await("Edit")
        assertTrue(SemanticsProperties.Disabled in s.button("Edit").config)
        s.touchFirst("Show")
        s.await(SECRET)
        pages.page = VaultPages.Page.List
        s.await("Try the recovery page")
        s.touch("Try the recovery page")
        s.await("Try it")
        pages.kitText = kit.text
        s.write("The six words", kit.words.joinToString(" "))
        s.waitFor("both there") { SemanticsProperties.Disabled !in s.button("Try it").config }
        s.touch("Try it")
        s.waitFor("ready again") { "Try the recovery page" !in s.texts() && "Add" in s.says() && SemanticsProperties.Disabled !in s.button("Add").config }
    }

    @Test
    fun aPhoneThatCannotSaysWhy() {
        for ((can, says) in listOf(VaultAble.NoFinger to "Set up a fingerprint", VaultAble.TooOld to "December 2025 update", VaultAble.None to "nothing that could guard")) {
            able = can
            model.look()
            val s = screen()
            s.waitFor(says) { s.texts().any { says in it } }
            assertFalse("Set up a vault" in s.texts())
        }
        able = VaultAble.Ready
        signs = null
        val s = screen()
        s.await("Go to the settings")
        assertFalse("Set up a vault" in s.texts())
    }

    @Test
    fun everythingFitsInLargeType() = fits()

    @Test
    @Config(qualifiers = "tr-w390dp-h1800dp-mdpi")
    fun everythingFitsInTurkish() = fits()

    private fun fits() {
        ready()
        for ((look, large) in listOf(Look.Holo to true, Look.Ra to false, Look.RaLight to false, Look.Liquid to false)) {
            val s = screen(look, large)
            fun page(p: VaultPages.Page, name: String) {
                pages.page = p
                pages.item = if (p == VaultPages.Page.List || p == VaultPages.Page.About || p == VaultPages.Page.Take) null else model.view.value.items.first { it.text.title == "Example shop" }.item
                pages.form = if (p == VaultPages.Page.Form) VaultForm(model.view.value.items.first { it.item == pages.item }) else null
                var frames = 0
                s.waitFor(name) { ++frames > 10 }
                s.fits(390)
                s.shot("$name-${look.name}-${if (large) "large" else java.util.Locale.getDefault().language}")
            }
            page(VaultPages.Page.List, "list")
            page(VaultPages.Page.Item, "item")
            page(VaultPages.Page.Form, "form")
            page(VaultPages.Page.About, "about")
            page(VaultPages.Page.Take, "take")
            pages.take = readCsv(table.encodeToByteArray())
            page(VaultPages.Page.Take, "take-look")
            pages.forgetTake()
            pages.taken = TakenIn(2, listOf("A very long note"))
            page(VaultPages.Page.Take, "take-done")
            pages.taken = null
            page(VaultPages.Page.Fills, "fills-iphone")
        }
        // The same on a phone that fills in: the page, and the apps of an item.
        for (on in listOf(false, true)) {
            filler = Filler(on, {}) { listOf(SHOP_APP) }
            val s = screen(Look.Holo, true)
            for (p in listOf(VaultPages.Page.Fills, VaultPages.Page.Form)) {
                pages.page = p
                pages.item = if (p == VaultPages.Page.Form) model.view.value.items.first { it.text.title == "Example shop" }.item else null
                pages.form = if (p == VaultPages.Page.Form) VaultForm(model.view.value.items.first { it.item == pages.item }).apply { apps += SHOP_APP.id } else null
                var frames = 0
                s.waitFor("$p") { ++frames > 10 }
                s.fits(390)
                s.shot("$p-$on-${java.util.Locale.getDefault().language}")
            }
        }
    }

    @Test
    fun aFileThatWasStoppedHalfwayGoesOnWhereItStopped() {
        ready()
        val before = model.view.value.count
        pages.page = VaultPages.Page.Take
        pages.take = readCsv(("name,password,PIN\n" + (1..120).joinToString("") { "Item $it,made-up-$it,${if (it == 7) "1" else ""}\n" }).encodeToByteArray())
        pages.takeLost = pages.take!!.lost
        val s = screen()
        s.await("Found in the file: 120")
        assertTrue("Columns of the file that are not taken in: PIN. Look at them before you delete the file." in s.texts())
        signsLeft = 1
        s.touch("Take them in")
        s.await("Found in the file: 20")
        assertEquals(before + 100, model.view.value.count)
        signsLeft = null
        s.touch("Take them in")
        s.await("Taken into the vault: 120")
        assertTrue(s.texts().any { "PIN" in it }, "said again where the file is to be deleted")
        assertEquals(before + 120, model.view.value.count)
    }

    // --- filling in ------------------------------------------------------------------------------

    private val SHOP_APP = AppHere("Example shop's app", "android://${"A".repeat(86)}@com.example.shop")
    private val shop = FillPlace.Site("shop.example.com", "com.android.chrome")
    private var given: Filled? = null
    private var closed = false

    /** The page over another app's form, with the vault locked as it always is then. */
    private fun filling(place: FillPlace, password: Boolean = true): Screen {
        model.lock()
        given = null
        closed = false
        return Screen(Look.Holo) { FillScreen(model, place, password) { given = it; closed = true } }
    }

    @Test
    fun aFormGetsWhatIsForItsPlace() {
        ready()
        filling(shop).waitFor("filled in, as there is only one") { closed }
        assertEquals("me@example.com" to SECRET, given!!.account to given!!.password)

        // The first step of two asks for no secret, and gets none.
        filling(shop, password = false).waitFor("the account") { closed }
        assertEquals("me@example.com" to null, given!!.account to given!!.password)

        for (other in listOf(FillPlace.Site("shop.example.com.evil.example", "com.android.chrome"), FillPlace.App("com.example.shop", setOf(SHOP_APP.id)))) {
            val s = filling(other)
            s.await("There is nothing in the vault for this place, so nothing is filled in.")
            assertFalse(s.texts().any { "Example shop" in it || "A second one" in it }, "nothing else of the vault is offered: ${s.texts()}")
            assertFalse(closed)
            s.shot("fill-nothing-${other.name}")
            s.touch("Close, fill nothing in")
            s.waitFor("closed") { closed }
            assertEquals(null, given)
        }
    }

    /** Of the same site, but another address: both stand there, and the only one waits for the person all the same. */
    @Test
    fun anotherAddressOfTheSameSiteIsShownBeforeItIsFilledIn() {
        ready()
        val login = FillPlace.Site("login.example.com", "com.android.chrome")
        val s = filling(login)
        s.await("Saved for: shop.example.com")
        assertTrue(listOf("login.example.com", "Example shop", "This was saved for another address of the same site. Look at both addresses first.").all { it in s.texts() }, "${s.texts()}")
        s.waitFor("nothing goes on") { !model.view.value.busy }
        assertFalse(closed)
        s.shot("fill-near")
        s.touchFirst("Example shop")
        s.waitFor("filled in") { closed }
        assertEquals(SECRET, given!!.password)

        // One for exactly this page stands first, and nothing beside it.
        add("The sign-in", "https://login.example.com")
        val t = filling(login)
        t.await("The sign-in")
        assertTrue(t.texts().let { all -> listOf("The sign-in", "This was saved for another address of the same site. Look at both addresses first.", "Example shop").map(all::indexOf).let { -1 !in it && it == it.sorted() } }, "${t.texts()}")
        t.shot("fill-exact-and-near")
        assertEquals(1, t.texts().count { it.startsWith("Saved for: ") })
        assertFalse(closed)
    }

    @Test
    fun ofSeveralThePersonPicksAndANoFillsInNothing() {
        ready()
        runBlocking { assertTrue(model.save(VaultDraft(null, null, "Shop, for work", "work@example.com", listOf("https://shop.example.com/login"), emptyList(), mapOf(SecretKind.Password to VaultSecret("made-up-2"))))) }
        val s = filling(shop)
        s.await("Shop, for work")
        assertTrue("Example shop" in s.texts() && "A second one" !in s.texts())
        assertFalse(closed, "nobody chose yet")
        s.shot("fill-several")
        declines = true
        s.touchFirst("Shop, for work")
        s.waitFor("the no") { !model.view.value.busy }
        assertFalse(closed)
        declines = false
        s.touchFirst("Shop, for work")
        s.waitFor("filled in") { closed }
        assertEquals("work@example.com" to "made-up-2", given!!.account to given!!.password)

        // A no to the vault itself shows nothing of it.
        declines = true
        val t = filling(shop)
        t.await("Unlock")
        assertFalse(t.texts().any { "Shop" in it || "@" in it })
        assertFalse(closed)
    }

    // --- keeping what was typed ---------------------------------------------------------------------

    private var kept: KeptAs? = null
    private fun keeping(account: String, password: String, host: String = "login.example.com", large: Boolean = false): Screen {
        model.lock()
        kept = null
        closed = false
        val typed = Typed(FillPlace.Site(host, "com.android.chrome"), account, password)
        return Screen(Look.Ra) {
            val here = @Composable { KeepScreen(model, typed, host) { kept = it; closed = true } }
            Box(Modifier.fillMaxSize().background(Look.current.colors.bg)) { if (large) Large(here) else here() }
        }
    }
    private fun secretOf(title: String) = runBlocking {
        withTimeout(10_000) { model.view.first { !it.busy } }
        val e = model.view.value.items.single { it.text.title == title }
        assertTrue(model.reveal(e.item, e.sides.single().ver, SecretKind.Password))
        model.view.value.shown!!.secret.also { model.hideShown() }
    }

    /** The item of the same account is what it goes into, unless the person says else; the password itself stands nowhere. */
    @Test
    fun aTypedPasswordOfAKnownAccountGoesIntoItsItem() {
        ready()
        val s = keeping("me@example.com", "made-up-typed-1")
        s.await("Keep it")
        for (t in listOf("login.example.com", "Example shop", "Saved for: shop.example.com", "The item gets this password. The one before it stays beside it.")) assertTrue(t in s.texts(), "$t in ${s.texts()}")
        assertTrue(s.texts().none { "made-up" in it || it == "A second one" }, "${s.texts()}")
        assertTrue("Name" !in s.texts(), "it is no new item")
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("keep-over")
        s.touch("Keep it")
        s.waitFor("kept") { closed }
        assertEquals(KeptAs.Changed, kept)
        assertEquals("made-up-typed-1" to listOf(SECRET), secretOf("Example shop").let { x -> x.secret to x.old.map { it.secret } })
    }

    @Test
    fun aTypedPasswordOfANewAccountBecomesAnItem() {
        ready()
        val before = model.view.value.count
        val s = keeping("new@example.com", "made-up-typed-1")
        s.await("Name")
        s.shot("keep-new")
        // Left without a yes, nothing is there.
        s.touch("Close, keep nothing")
        s.waitFor("closed") { closed }
        assertEquals(null to before, kept to model.view.value.count)

        val t = keeping("new@example.com", "made-up-typed-1", "shop.example.org")
        t.await("Name")
        assertTrue("Where to keep it" !in t.texts(), "there is nothing for that site to choose from")
        signsLeft = 0
        t.touch("Keep it")
        t.waitFor("the no") { !model.view.value.busy }
        assertEquals(false to before, closed to model.view.value.count)
        signsLeft = null
        t.write("Name", "New shop")
        t.touch("Keep it")
        t.waitFor("kept") { closed }
        assertEquals(KeptAs.New, kept)
        assertEquals("made-up-typed-1", secretOf("New shop").secret)
        assertEquals("new@example.com" to listOf("https://shop.example.org"), model.view.value.items.single { it.text.title == "New shop" }.text.let { it.account to it.sites })
    }

    @Test
    @Config(sdk = [35], qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun thePageForWhatWasTypedFitsInTurkishAndLarge() {
        ready()
        val s = keeping("someone.with.a.long.name@example.com", "made-up-typed-1", large = true)
        s.await("Sakla")
        s.pick("Example shop")
        s.await("Kaydın hesabı da yukarıdaki olur.")
        s.shot("keep-tr-large")
    }

    @Test
    fun theAppsOfAnItemArePickedFromThePhone() {
        ready()
        filler = Filler(true, {}) { listOf(SHOP_APP, AppHere("Example shop's app", "android://${"B".repeat(86)}@com.example.shopp")) }
        val s = screen()
        s.await("Example shop")
        s.touch("Example shop")
        s.await("Edit")
        s.touch("Edit")
        s.await("Add an app")
        s.touch("Add an app")
        // Two that call themselves the same: the package says which is which.
        s.await("com.example.shopp")
        s.touchFirst("com.example.shop")
        s.waitFor("picked") { pages.form?.apps == listOf(SHOP_APP.id) }
        s.touch("Save")
        s.waitFor("saved") { model.view.value.items.any { it.text.apps == listOf(SHOP_APP.id) } }
        filling(FillPlace.App("com.example.shop", setOf(SHOP_APP.id))).waitFor("filled in") { closed }
        assertEquals(SECRET, given!!.password)
    }

    // --- chats ---------------------------------------------------------------------------------

    private val service by lazy { FakeVaultService(Loose, hub, jwkOf(Loose.encPublicKeyX963())) }

    /** The item that chats may ask for, with the service in the vault. */
    private fun withService(open: Boolean = true) = runBlocking {
        ready()
        assertTrue(model.letServiceIn(service.join()), "${model.view.value.problem}")
        assertTrue(model.save(VaultDraft(null, null, "Example API", "me@example.com", listOf("https://api.example.com/docs"), emptyList(), mapOf(SecretKind.Api to VaultSecret("made-up-api-key-1")))))
        if (open) assertTrue(model.openToChats(api.item, api.sides.single().ver, ChatRules(listOf("api.example.com"), listOf("GET", "POST"), listOf("/v1/"), "Authorization", "Bearer ")))
        withTimeout(10_000) { model.view.first { it.waiting == 0 } }
    }
    private val api get() = model.view.value.items.single { it.text.title == "Example API" }

    private fun asks(ask: String) = runBlocking {
        model.heard(service.request(deviceId(day), ask))
        withTimeout(10_000) { model.view.first { v -> v.asks.any { it.question.req == service.idOf(ask) } } }
    }

    private fun withSent(then: () -> Unit) {
        runBlocking { withTimeout(10_000) { model.view.first { it.waiting == 0 } } }
        then()
    }

    /** Address and action first, what the chat says of itself apart from them and after them, and no account while the vault is locked. */
    private val table = "name,url,username,password,note\n" +
        "Example shop,https://shop.example.com/login,me@example.com,made-up-11,\nMail,https://mail.example.com,me,made-up-12,\nWiki,https://wiki.example.com,me,made-up-13,\nnothing,,,,\n"

    @Test
    fun aFileIsTakenInAndThePersonIsToldToDeleteIt() {
        ready()
        val s = screen()
        s.waitFor("the list") { "Add" in s.says() }
        s.touch(MORE)
        s.touch("Take in passwords from a file")
        s.await("This file has all your passwords in clear")
        s.shot("take")
        // Choosing the file locks the vault: what was read waits for it to be opened.
        model.lock()
        pages.take = readCsv(table.encodeToByteArray())
        s.await("The file was read. Unlock the vault to see what is in it.")
        assertFalse(s.texts().any { "Mail" in it })
        s.touch("Unlock")
        s.await("Found in the file: 3")
        s.waitFor("what is left out") { s.texts().any { it.startsWith("Lines without a password") && "1" in it } && s.texts().any { it.startsWith("Already in the vault") && "1" in it } }
        assertTrue("Mail" in s.texts() && "Example shop" !in s.texts())
        assertFalse(s.texts().any { "made-up-1" in it }, "no password is shown")
        s.shot("take-look")
        s.touch("Take them in")
        s.await("Now delete the file")
        assertTrue("Taken into the vault: 2" in s.texts())
        assertEquals(null, pages.take)
        s.shot("take-done")
        s.touch("To the vault")
        s.await("Wiki")

        s.touch(MORE)
        // Once it was looked at, it does not wait behind the lock.
        s.touch("Take in passwords from a file")
        s.await("Choose the CSV file")
        pages.take = readCsv(table.encodeToByteArray())
        s.await("Found in the file: 3")
        s.waitFor("nothing new") { SemanticsProperties.Disabled in s.button("Take them in").config }
        s.touch("Take these in as well, as items of their own")
        s.waitFor("all of them") { SemanticsProperties.Disabled !in s.button("Take them in").config }
        s.touch("Lock")
        s.await("Choose the CSV file")
        assertEquals(null, pages.take)
        assertFalse(pages.takeAll)
    }

    /** What happened and what to do, with the item's name only while the vault is open; on the first page without a name. */
    @Test
    fun anAnswerThatWasHeldBackIsReadOnce() {
        withService()
        val item = api.item
        fun held(req: String) = runBlocking {
            model.heard(service.held(deviceId(day), service.idOf(req), item))
            withTimeout(10_000) { model.view.first { v -> service.idOf(req) in v.settled } }
        }
        held("one")
        val s = screen()
        s.waitFor("the item's name") { s.texts().any { it.startsWith("Example API: a site showed a piece of this key") } }
        assertTrue(s.texts().any { it.startsWith("If you do not know why, or it happens again, change the key") })
        s.shot("held-open")
        s.touch("Lock")
        s.waitFor("no name") { s.texts().any { it.startsWith("A site showed a piece of one of your keys") } }
        assertTrue(s.texts().none { "Example API" in it })
        s.shot("held-locked")
        held("two")
        s.waitFor("the second time") { s.texts().any { it.startsWith("This happened 2 times within 30 days. Change the key") } }
        s.shot("held-again")
        assertFalse("Got it" in s.texts(), "not before it stands there which item it was")
        s.touch("Unlock")
        s.await("Got it")
        s.touch("Got it")
        s.waitFor("read") { "Got it" !in s.texts() }
        // The service says both again.
        held("one"); held("two")
        assertEquals(emptyList(), model.view.value.held)
        assertFalse("Got it" in s.texts())
    }

    @Test
    fun anAnswerThatWasHeldBackFitsInLargeType() = heldFits("large", "Got it")

    @Test
    @Config(qualifiers = "tr-w390dp-h1800dp-mdpi")
    fun anAnswerThatWasHeldBackFitsInTurkish() = heldFits("tr", "Anladım")

    private fun heldFits(name: String, seen: String) {
        withService()
        runBlocking {
            for (r in listOf("one", "two")) model.heard(service.held(deviceId(day), service.idOf(r), api.item))
            model.heard(service.held(deviceId(day), service.idOf("three"), "0".repeat(32)))
            withTimeout(10_000) { model.view.first { it.held.size == 2 } }
        }
        val s = screen(large = name == "large")
        s.await(seen)
        s.fits(390)
        s.shot("held-$name")
        model.lock()
        s.waitFor("locked") { seen !in s.texts() }
        s.fits(390)
        s.shot("held-$name-locked")
    }

    /** The first page can be seen by whoever looks at the phone, and in the list of recent apps. */
    @Test
    fun theFirstPageNamesNoItemOfAnAnswerThatWasHeldBack() {
        withService()
        runBlocking {
            model.heard(service.held(deviceId(day), service.idOf("one"), api.item))
            withTimeout(10_000) { model.view.first { it.held.isNotEmpty() } }
        }
        assertTrue(model.view.value.open)
        var opened = false
        val s = Screen(Look.Holo) { VaultNotice(model) { opened = true } }
        s.await("The vault held back an answer, and your approval ended.")
        assertTrue(s.texts().none { "Example" in it }, "${s.texts()}")
        s.touch("Vault")
        assertTrue(opened)
    }

    @Test
    fun aRequestIsShownWholeAndApprovedOnlyWithTheVaultOpen() {
        withService()
        model.lock()
        declines = true
        val s = screen()
        s.saidNo()
        asks(service.question("POST", "/v1/things?a=1", 3, mapOf("body" to buildJsonObject { put("type", "application/json"); put("text", "{\"a\":\u202e1}") })))
        s.await("api.example.com")
        val locked = s.texts()
        for (t in listOf("POST /v1/things?a=1", "Sends or creates something", "{\"a\":⟨U+202E⟩1}", "writer · project landing-page · task LP-3", "“I need the list of things.”", "Open the vault to see whose account this is.")) assertTrue(t in locked, "$t in $locked")
        assertTrue(locked.none { "Example API" in it || "me@example.com" in it || it == "Approve" })
        val at = listOf("api.example.com", "POST /v1/things?a=1", "Who it says it is", "writer · project landing-page · task LP-3", "The chat says this of itself. Nobody has checked it.", "Why, in the chat's words", "“I need the list of things.”").map(locked::indexOf)
        assertEquals(at.sorted(), at)
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("ask-locked")
        s.touchFirst("Unlock")
        s.await("Example API · me@example.com")
        s.shot("ask")
        // Once is chosen, whatever the chat asked for.
        s.yes("Approve")
        s.waitFor("the word of the service") { s.texts().any { it.startsWith("Approved: api.example.com.") } }
        assertEquals(listOf("made-up-api-key-1" to 1L), service.got.toList())
        assertTrue("A chat asks to use a secret" !in s.texts())
        // What the screen began goes on in the thread that "asks" holds.
        s.waitFor("no more work") { !model.view.value.busy }

        asks(service.question(count = 3))
        s.await("Up to 3 times within 2 min, just this request")
        s.touch("Up to 3 times within 2 min, just this request")
        s.yes("Approve")
        s.waitFor("the second") { service.got.size == 2 }
        assertEquals(3L, service.got.last().second)
        s.waitFor("no more work") { !model.view.value.busy }

        asks(service.question(path = "/v2/other"))
        s.await("This is not among the requests you allowed for this item. You can only reject it.")
        assertTrue("Approve" !in s.texts())
        s.shot("ask-outside")
        s.waitFor("no more work") { !model.view.value.busy }
        s.touch("Reject")
        s.waitFor("declined") { s.texts().any { it.startsWith("Rejected: api.example.com.") } }
        assertEquals("vault.deny", service.heard.last())
        assertEquals(2, service.got.size)
    }

    // --- the person's browser ------------------------------------------------------------------

    private fun browses(host: String = "shop.example.com", over: Map<String, JsonElement?> = emptyMap()) = runBlocking {
        withTimeout(10_000) { model.view.first { !it.busy } }
        val ask = service.form(host, over)
        model.heard(service.request(deviceId(day), ask))
        withTimeout(10_000) { model.view.first { v -> v.browser.any { it.req == service.idOf(ask) } } }.browser.first { it.req == service.idOf(ask) }
    }
    private fun offers(account: String = "me@example.com", secret: String = "made-up-new-1", host: String = "shop.example.com") = runBlocking {
        withTimeout(10_000) { model.view.first { !it.busy } }
        val (req, offer) = service.offer(model.view.value.phones.single().kid, account, secret, host)
        model.heard(service.command(deviceId(day), "vault.offer", offer))
        withTimeout(10_000) { model.view.first { v -> v.browser.any { it.req == req } } }.browser.first { it.req == req }
    }
    private fun add(title: String, site: String, account: String = "me@example.com") = runBlocking {
        assertTrue(model.save(VaultDraft(null, null, title, account, listOf(site), emptyList(), mapOf(SecretKind.Password to VaultSecret("made-up-$title")))))
    }

    /** Address and code first, also while it is locked; then only what is for this address. */
    @Test
    fun aFormOfTheBrowserIsFilledInAfterAYes() {
        withService()
        add("Lookalike", "https://shop-example.com")
        model.lock()
        declines = true
        val s = screen()
        s.saidNo()
        val q = browses()
        s.await("Your browser asks for a password")
        for (t in listOf("shop.example.com", q.code, "The same address and code stand in your browser. If yours are different, reject it.", "Unlock the vault to see whether something in it is for this address.")) assertTrue(t in s.texts(), "$t in ${s.texts()}")
        assertTrue(s.texts().none { it == "Fill in" || "me@example.com" in it || it == "Example shop" })
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("form-locked")
        s.touchFirst("Unlock")
        s.await("What is filled in")
        val card = s.texts().let { it.subList(it.indexOf("Your browser asks for a password"), it.indexOf("Reject")) }
        assertTrue("Example shop" in card && "me@example.com" in card && "Lookalike" !in card, "$card")
        s.shot("form-one")
        s.yes("Fill in")
        s.await("Sent to your browser: shop.example.com.")
        assertEquals(mapOf("account" to "me@example.com", "secret" to SECRET), service.filled.single().mapValues { it.value.jsonPrimitive.content })
        assertTrue("Your browser asks for a password" !in s.texts())

        // The code goes along only when the person says so.
        browses()
        s.await("Send the one-time code of this moment too")
        s.touch("Send the one-time code of this moment too")
        s.waitFor("twice") { s.texts().any { it.startsWith("Filling in asks for your fingerprint twice") } }
        s.shot("form-code")
        s.yes("Fill in")
        s.waitFor("the code") { service.filled.size == 2 }
        assertEquals(setOf("account", "secret", "code"), service.filled.last().keys)
        s.waitFor("no more work") { !model.view.value.busy }

        // Of several none is chosen before.
        add("Shop at work", "https://shop.example.com", "work@example.com")
        browses()
        s.await("work@example.com")
        assertTrue(SemanticsProperties.Disabled in s.button("Fill in").config)
        s.shot("form-several")
        s.pick("work@example.com")
        s.waitFor("picked") { SemanticsProperties.Disabled !in s.button("Fill in").config }
        s.yes("Fill in")
        s.waitFor("the third") { service.filled.size == 3 }
        assertEquals("work@example.com", service.filled.last().getValue("account").jsonPrimitive.content)
        s.waitFor("no more work") { !model.view.value.busy }

        // From another address of the same site: both addresses stand there.
        browses("login.example.com")
        s.await("login.example.com")
        assertEquals(2, s.texts().count { it == "Saved for: shop.example.com" }, "${s.texts()}")
        s.pick("work@example.com")
        s.await("This was saved for another address of the same site. Look at both addresses first.")
        s.shot("form-near")
        s.yes("Fill in")
        s.waitFor("the fourth") { service.filled.size == 4 }
    }

    /** One that comes just when the person presses takes no yes for a moment; and what was picked for one item is not kept for another. */
    @Test
    fun aRequestThatSlidesUnderTheFingerTakesNoYes() {
        withService()
        add("Shop at work", "https://shop.example.com", "work@example.com")
        val s = screen()
        s.await("Shop at work")
        browses("api.example.org")
        s.await("Your browser asks for a password")
        browses()
        s.await("What is filled in")
        s.pick("Shop at work")
        s.waitFor("ready") { SemanticsProperties.Disabled !in s.button("Fill in").config }
        browses("other.example.org")
        s.await("other.example.org")
        assertTrue(SemanticsProperties.Disabled in s.button("Fill in").config)
        s.waitFor("ready again") { SemanticsProperties.Disabled !in s.button("Fill in").config }
        // The one that was picked goes: the one that is left was not picked.
        val e = model.view.value.items.single { it.text.title == "Shop at work" }
        runBlocking { withTimeout(10_000) { model.view.first { !it.busy } }; assertTrue(model.delete(e.item, e.sides.map { it.ver })) }
        s.waitFor("gone") { "Shop at work" !in s.texts() }
        repeat(120) { s.waitFor("a while") { true }; org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(16)) }
        assertTrue(SemanticsProperties.Disabled in s.button("Fill in").config)
        assertEquals(0, service.filled.size)
    }

    @Test
    fun anAddressThatIsOnlyLikeItGetsNothingAndCanOnlyBeRejected() {
        withService()
        val s = screen()
        s.await("Example shop")
        browses("shop.example.com.evil.example")
        s.await("There is nothing in the vault for this place, so nothing is filled in.")
        assertTrue("shop.example.com.evil.example" in s.texts())
        assertTrue(s.texts().none { it == "Fill in" || it == "What is filled in" })
        s.shot("form-nothing")
        s.touch("Reject")
        s.await("Rejected: shop.example.com.evil.example. Nothing was sent.")
        assertEquals(listOf("vault.deny"), service.heard.toList())
        s.waitFor("no more work") { !model.view.value.busy }
        // The person waits in front of it: it says that it ended.
        browses(over = mapOf("until" to JsonPrimitive(nowMillis() + 2_000)))
        s.await("Your browser asks for a password")
        s.await("Your browser's request for shop.example.com has ended.")
        assertTrue("Your browser asks for a password" !in s.texts())
        assertEquals(0, service.filled.size)
    }

    @Test
    fun aNewPasswordOfTheBrowserIsKeptWhereThePersonSays() {
        withService()
        val s = screen()
        s.await("Example shop")
        val q = offers("new@example.com", host = "new.example.org")
        s.await("Your browser offers a new password")
        assertTrue(listOf("new.example.org", q.code).all { it in s.texts() } && s.texts().none { "new@example.com" in it || "made-up-new" in it })
        s.shot("offer")
        s.yes("Open the offer")
        s.await("new@example.com")
        assertTrue(s.texts().none { "made-up-new" in it }, "the password itself is not shown")
        // Nothing in the vault is for it, so there is nothing to choose.
        assertTrue("Where to keep it" !in s.texts())
        s.shot("offer-new")
        s.write("Name", "New shop")
        s.yes("Keep it")
        s.await("Kept in the vault: new.example.org.")
        s.await("New shop")
        assertEquals(listOf(q.req), service.saved.toList())
        assertEquals("new@example.com" to listOf("https://new.example.org"), model.view.value.items.single { it.text.title == "New shop" }.text.let { it.account to it.sites })
        s.waitFor("no more work") { !model.view.value.busy }

        // Of another account than the item that is there: as a new one, unless the person says else.
        val again = offers("other@example.com", "made-up-new-2")
        s.await("Open the offer")
        s.yes("Open the offer")
        s.await("Where to keep it")
        assertTrue("Name" in s.texts() && "The item gets this password. The one before it stays beside it." !in s.texts())
        s.pick("Example shop")
        s.await("The item gets the account above, too.")
        s.shot("offer-over")
        s.yes("Keep it")
        s.waitFor("kept") { again.req in service.saved }
        s.waitFor("no more work") { !model.view.value.busy }
        val e = model.view.value.items.single { it.text.title == "Example shop" }
        assertEquals("other@example.com", e.text.account)
        runBlocking { assertTrue(model.reveal(e.item, e.sides.single().ver, SecretKind.Password)) }
        assertEquals("made-up-new-2" to listOf(SECRET), model.view.value.shown!!.secret.let { x -> x.secret to x.old.map { it.secret } })
    }

    /** On another page of the vault the person is told, and in large letters and Turkish all of it is there. */
    @Test
    @Config(sdk = [35], qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun theBrowsersCardsFitInTurkishAndLarge() {
        withService()
        add("Shop at work", "https://shop.example.com", "someone.with.a.long.name@example.com")
        val s = screen(large = true)
        browses()
        s.await("Tarayıcın bir şifre istiyor")
        s.pick("Example shop")
        s.await("Şu anki tek kullanımlık kodu da gönder")
        s.fits(390)
        s.shot("form-tr-large")
        s.touch("Reddet")
        s.await("Reddedildi: shop.example.com. Hiçbir şey gönderilmedi.")
        val q = offers("new@example.com")
        s.await("Öneriyi aç")
        runBlocking { assertTrue(model.openOffer(q.req)) }
        s.await("Nereye saklansın")
        s.pick("Example shop")
        s.await("Kaydın hesabı da yukarıdaki olur.")
        s.fits(390)
        s.shot("offer-tr-large")
        pages.page = VaultPages.Page.About
        s.await("Kasada bir istek seni bekliyor.")
        s.touch("İsteğe bak")
        s.await("Tarayıcın yeni bir şifre öneriyor")
    }

    /** What chats may ask for: the old value and the new one beside each other, and nothing is opened by filling it in. */
    @Test
    fun openingAnItemToChatsShowsWhatWasAndWhatWillBe() {
        withService(open = false)
        val s = screen()
        s.await("Example API")
        s.touch("Example API")
        s.await("Open to chats…")
        assertTrue("Personal: no chat sees it or knows that it is there." in s.texts())
        s.touch("Open to chats…")
        s.await("What changes")
        // The address comes from the item's site; which paths there, the person says.
        assertEquals("api.example.com", pages.rules!!.hosts)
        assertTrue(SemanticsProperties.Disabled in s.button("Open to chats").config)
        s.write("Paths; with / at the end, all below it too", "v1")
        s.await("A path begins with / and has no special signs.")
        s.write("Paths; with / at the end, all below it too", "/v1/")
        s.waitFor("a rule that can be") { SemanticsProperties.Disabled !in s.button("Open to chats").config }
        for (t in listOf("Now", "After", "Closed", "May ask, you approve", "Authorization: Bearer •••")) assertTrue(t in s.texts(), t)
        s.shot("rules-new")
        assertEquals(emptyList(), service.cards())
        s.touch("Open to chats")
        s.waitFor("open") { s.texts().any { it.startsWith("Open to chats: they may ask") } }
        withSent { assertEquals("/v1/", service.cards().single().second.getValue("paths").jsonArray.single().jsonPrimitive.content) }

        s.touch("Change what chats may ask for")
        s.await("What changes")
        assertTrue(SemanticsProperties.Disabled in s.button("Save the change").config, "nothing changed yet")
        s.touch("DELETE · Deletes something")
        s.await("GET, DELETE")
        assertTrue("GET" in s.texts())
        s.shot("rules-change")
        s.touch("Save the change")
        s.await("Close to chats…")
        s.touch("Close to chats…")
        s.await("What changes")
        s.shot("rules-close")
        s.touch("Close to chats")
        s.await("Personal: no chat sees it or knows that it is there.")
        withSent { assertEquals(emptyList(), service.cards()) }
    }

    @Test
    fun theServiceIsLetInWithItsCode() {
        ready()
        val s = screen()
        s.waitFor("the list") { "Add" in s.says() }
        s.touch(MORE)
        s.touch("Chats and the service on your Mac")
        s.await("Let the service in")
        assertTrue(SemanticsProperties.Disabled in s.button("Let the service in").config)
        s.write("Code of the service", deviceCode(service.jwk))
        s.waitFor("a code") { SemanticsProperties.Disabled !in s.button("Let the service in").config }
        s.touch("Let the service in")
        s.waitFor("the refusal") { !model.view.value.busy && s.texts().any { it.startsWith("Nobody with this code waits.") } }
        s.write("Code of the service", service.join())
        s.waitFor("a code again") { SemanticsProperties.Disabled !in s.button("Let the service in").config }
        s.touch("Let the service in")
        s.await("No item is open to chats.")
        assertTrue(model.view.value.code in s.texts())
        s.shot("service")
        assertEquals("", pages.code)
        s.waitFor("no more work") { SemanticsProperties.Disabled !in s.button("Lock the service").config }
        s.touch("Lock the service")
        s.await("The service is locked. It takes no requests until you unlock it.")
        s.waitFor("no more work") { SemanticsProperties.Disabled !in s.button("Unlock the service").config }
        s.touch("Unlock the service")
        s.await("The service is unlocked and takes requests again.")
        assertEquals(listOf(true, false), service.locks.toList())
        s.waitFor("no more work") { SemanticsProperties.Disabled !in s.button("Take the service out").config }
        s.touch("Take the service out")
        s.await("Yes, take it out")
        s.touch("Yes, take it out")
        s.await("Let the service in")
        assertEquals(null, model.view.value.service)
    }

    /** In Turkish and in large type nothing of it is cut away or missing. */
    @Test
    @Config(qualifiers = "tr-w390dp-h2400dp-mdpi")
    fun aRequestInTurkishAndInLargeType() {
        withService()
        asks(service.question(count = 3))
        val s = screen(large = true)
        s.await("Bir sohbet gizli bir bilgi kullanmak istiyor")
        for (t in listOf("api.example.com", "GET /v1/things", "Okur", "Example API · me@example.com", "Bir kez, 2 dk içinde", "En çok 3 kez, 2 dk içinde, yalnız bu istek", "writer · proje landing-page · görev LP-3", "Onayla", "Reddet")) assertTrue(t in s.texts(), "$t in ${s.texts()}")
        s.fits(390)
        s.shot("ask-tr-large")
        pages.rules = RulesForm(api.item, api.sides.single().ver, "Example API", api.text.chats, emptyList())
        for ((page, name) in listOf(VaultPages.Page.Rules to "rules", VaultPages.Page.Chats to "service")) {
            pages.page = page
            var frames = 0
            s.waitFor(name) { ++frames > 10 }
            s.fits(390)
            s.shot("$name-tr-large")
        }
    }
}

private fun androidx.activity.ComponentActivity.onSaveInstanceStateForTest(to: Bundle) =
    android.app.Activity::class.java.getDeclaredMethod("onSaveInstanceState", Bundle::class.java).apply { isAccessible = true }.invoke(this, to)
