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
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.shared.BigMemory
import com.aitrackingsystem.shared.Confirm
import com.aitrackingsystem.shared.DeviceSigner
import com.aitrackingsystem.shared.Envelope
import com.aitrackingsystem.shared.EnvelopeSigner
import com.aitrackingsystem.shared.FakeVaultHub
import com.aitrackingsystem.shared.Hub
import com.aitrackingsystem.shared.JcaCrypto
import com.aitrackingsystem.shared.KeyGone
import com.aitrackingsystem.shared.LooseKey
import com.aitrackingsystem.shared.Protocol
import com.aitrackingsystem.shared.Sealer
import com.aitrackingsystem.shared.SecretKind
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
import com.aitrackingsystem.shared.deviceId
import com.aitrackingsystem.shared.jwkOf
import com.aitrackingsystem.shared.nowMillis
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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SECRET = "Made-up-4711"

/** The vault's screens on the real engine, with keys that ask nobody and a hub that is not one. Made-up secrets only. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "en-w390dp-h1800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VaultScreenTest {
    private object Loose : JcaCrypto() {
        override fun encPublicKeyX963() = own.publicX963
        override fun agree(peerX963: ByteArray): ByteArray = error("opens nothing of a vault")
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
    private val pages = VaultPages()

    private val model by lazy {
        VaultModel(Loose, day, object : VaultSigner {
            override val vaultJwk get() = signs?.let { jwkOf(it.publicX963) }
            override suspend fun vaultRecord(typ: String, body: JsonObject, now: Long, what: Confirm): Envelope {
                val payload = recordPayload(typ, body, now)
                return Envelope(kid = deviceId(vaultJwk!!), payload = payload, sig = signatureText(Loose.looseSign(signs!!.half, (Protocol.RECORD_CONTEXT + payload).encodeToByteArray())))
            }
        }, object : VaultKeys {
            private var open: LooseKey? = null
            private var release: LooseKey? = null
            override val soft = false
            override fun able() = able
            override fun openX963() = open?.publicX963
            override fun releaseX963() = release?.publicX963
            override fun make() { open = Loose.looseKey(); release = Loose.looseKey() }
            override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray = Loose.looseAgree((open ?: throw KeyGone()).half, peerX963)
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
    private fun screen(look: Look = Look.Holo, large: Boolean = false) = Screen(look) {
        val here = @Composable { VaultScreen(model, pages, UiState(stage = UiState.Stage.Ready), {}) { left = true } }
        val c = Look.current.colors
        CompositionLocalProvider(LocalContentColor provides c.text, LocalTextStyle provides LocalTextStyle.current.copy(fontSize = 15.sp, lineHeight = 1.4.em)) {
            Box(Modifier.fillMaxSize().background(c.bg)) { if (large) Large(here) else here() }
        }
    }

    /** To be looked at: AITRACK_SHOTS names a folder for the pictures. */
    private fun Screen.shot(name: String) {
        val to = System.getenv("AITRACK_SHOTS") ?: return
        val v = activity.window.decorView
        val b = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(b))
        File(to, "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun Screen.write(field: String, text: String) = nodes().last { SemanticsActions.SetText in it.config && field in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }.config[SemanticsActions.SetText].action!!(AnnotatedString(text))
    /** The uppermost of several that are called the same. */
    private fun Screen.touchFirst(name: String) {
        fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)
        nodes().first { n -> SemanticsActions.OnClick in n.config && under(n).any { u -> u.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == name } } }.config[SemanticsActions.OnClick].action!!.invoke().let(::assertTrue)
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
        assertFalse(s.texts().any { it == "Add" }, "nothing can be added before the recovery was tried")
        pages.kitText = "Printed:\n${kit.text}"
        s.write("The six words", kit.words.reversed().joinToString(" "))
        s.waitFor("the page") { "The page is open." in s.texts() }
        s.shot("try")
        s.touch("Try it")
        s.waitFor("the refusal") { s.texts().any { "does not open with these words" in it } }
        s.write("The six words", kit.words.joinToString("\n") { it.uppercase() })
        s.waitFor("the new words, and no more work") { !model.view.value.busy && s.nodes().any { kit.words.first().uppercase() in (it.config.getOrNull(SemanticsProperties.EditableText)?.text ?: "") } }
        s.touch("Try it")
        s.await("Add")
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

    @Test
    fun whatIsLockedIsNotOnTheScreenNorInWhatTheSystemSaves() {
        ready()
        val s = screen()
        s.await("Example shop")
        assertTrue(s.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        s.shot("list")
        s.write("Search", "exam")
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
        s.await("Add")
        assertTrue(s.texts().none { it.startsWith("You tried the recovery page last on") })
    }

    /** The hub took a recovery and its answer got lost: "Set up a vault" says why it does not, and leads to the page. */
    @Test
    fun aRecoveryThatWasNotFinishedLeadsToThePage() {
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
        val s = screen()
        s.waitFor("says that it was not finished") { s.texts().any { it.startsWith("A recovery on this phone was not finished") } }
        s.shot("unsure")
        s.touch("Set up a vault")
        s.waitFor("why not") { s.texts().any { it.startsWith("No new vault was set up: this phone is already in one") } && "The six words" in s.texts() }
        s.shot("there")
        assertEquals(VaultPages.Page.Kit, pages.page)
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
        s.waitFor("ready again") { "Try the recovery page" !in s.texts() && "Add" in s.texts() && SemanticsProperties.Disabled !in s.button("Add").config }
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
        for ((look, large) in listOf(Look.Holo to true, Look.Ra to false, Look.Liquid to false)) {
            val s = screen(look, large)
            fun page(p: VaultPages.Page, name: String) {
                pages.page = p
                pages.item = if (p == VaultPages.Page.List || p == VaultPages.Page.About) null else model.view.value.items.first { it.text.title == "Example shop" }.item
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
        }
    }
}

private fun androidx.activity.ComponentActivity.onSaveInstanceStateForTest(to: Bundle) =
    android.app.Activity::class.java.getDeclaredMethod("onSaveInstanceState", Bundle::class.java).apply { isAccessible = true }.invoke(this, to)
