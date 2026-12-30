package com.aitrackingsystem.shared

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What the iPhone's key that asks for the person does around the Secure Enclave, which is played here. */
class EnclavePersonKeyTest {
    private class Played(var trouble: SignTrouble? = null, var makes: Boolean = true) : EnclaveKey {
        val reasons = mutableListOf<String>()
        override fun able() = Biometry.Ready
        override fun publicKeyX963(): ByteArray? = null
        override fun make() = makes
        override fun sign(data: ByteArray, reason: String, cancel: String, done: (ByteArray?, SignTrouble?) -> Unit) {
            reasons += reason
            if (trouble == null) done(data + 1, null) else done(null, trouble)
        }
        override fun stop() = Unit
        override fun forget() = Unit
    }

    private val played = Played()
    private val reader = Reader()
    private var text = "run this"
    private val key = EnclavePersonKey(played, reader) { what ->
        if (what == Confirm.SignIn) PersonWords("Sign in", text = "The app's own words", cancel = "Cancel", own = true) else PersonWords("Give a right", "Landing page", "Answer: yes", text, "Cancel")
    }
    private val answer = Confirm.Answer("Landing page", "A", "T-01", null, null, null, "yes")
    private val data = byteArrayOf(7)

    @Test
    fun whatComesFromElsewhereIsReadOnAPageBeforeTheFaceIsAskedFor() = runBlocking(Dispatchers.Unconfined) {
        val signed = async { key.sign(data, answer) }
        yield()
        assertEquals("run this", reader.page.value?.text)
        assertTrue(played.reasons.isEmpty(), "nobody is asked before it was read")
        reader.goOn()
        assertContentEquals(byteArrayOf(7, 1), signed.await())
        assertEquals(listOf("Give a right\nLanding page\nAnswer: yes"), played.reasons)
        assertNull(reader.page.value)
    }

    @Test
    fun whoGoesBackSignsNothing() = runBlocking(Dispatchers.Unconfined) {
        val shown = async { assertFailsWith<NoticeException> { key.sign(data, answer) } }
        yield()
        reader.goBack()
        shown.await()
        assertTrue(played.reasons.isEmpty())
    }

    @Test
    fun whatWasReadCountsForOneSignatureAndForThoseWordsOnly() = runBlocking(Dispatchers.Unconfined) {
        val read = async { key.show(answer) }
        yield()
        reader.goOn()
        read.await()
        key.sign(data, answer)
        assertNull(reader.page.value)
        val again = async { key.sign(data, answer) }
        yield()
        assertEquals("run this", reader.page.value?.text, "each signature is read for")
        reader.goOn()
        again.await()

        val before = async { key.show(answer) }
        yield()
        reader.goOn()
        before.await()
        text = "run something else"
        val other = async { key.sign(data, answer) }
        yield()
        assertEquals("run something else", reader.page.value?.text)
        reader.goOn()
        other.await()
        Unit
    }

    @Test
    fun theAppsOwnWordsNeedNoPage() = runBlocking(Dispatchers.Unconfined) {
        key.sign(data, Confirm.SignIn)
        assertNull(reader.page.value)
        assertEquals(listOf("Sign in"), played.reasons)
    }

    @Test
    fun eachTroubleIsSaidAsWhatItIs() = runBlocking(Dispatchers.Unconfined) {
        for ((trouble, say) in listOf(SignTrouble.NotConfirmed to Say.NotConfirmed, SignTrouble.Locked to Say.FingerLocked, SignTrouble.Failed to Say.KeyFailed)) {
            played.trouble = trouble
            assertEquals(say, assertFailsWith<NoticeException> { key.sign(data, Confirm.SignIn) }.say)
        }
        played.trouble = SignTrouble.KeyGone
        assertFailsWith<KeyGone> { key.sign(data, Confirm.SignIn) }
        played.makes = false
        assertFailsWith<NoticeException> { key.make() }
        Unit
    }

    /** What the everyday key gives when the phone was locked in between (SecureEnclaveSigner.swift): it must not go out as a signature. */
    @Test
    fun anEmptySignatureIsNone() {
        assertTrue(runCatching { signatureText(byteArrayOf()) }.exceptionOrNull() is Exception)
    }

    @Test
    fun theNameOfAVaultsItemIsNotToldToIos() = runBlocking {
        val words: suspend (Confirm) -> PersonWords = { PersonWords("Save an item", "Example shop", text = "3 items", cancel = "Cancel", own = true) }
        val signer = Played()
        EnclavePersonKey(signer, reader, words).sign(data, Confirm.Vault(VaultStep.Save, "Example shop"))
        assertEquals(listOf("Save an item"), signer.reasons)
        val told = mutableListOf<String>()
        val vault = object : EnclaveVault {
            override fun able() = Biometry.Ready
            override val soft = true
            override fun openX963(): ByteArray? = null
            override fun releaseX963(): ByteArray? = null
            override fun make() = false
            override fun agree(peerX963: ByteArray, reason: String, cancel: String, done: (ByteArray?, SignTrouble?) -> Unit) {
                told += reason
                if (told.size == 1) done(peerX963, null) else done(null, SignTrouble.KeyGone)
            }
            override fun release(peerX963: ByteArray, reason: String, cancel: String, payload: (ByteArray) -> ByteArray?, done: (ByteArray?, SignTrouble?) -> Unit) {
                told += reason
                payload(peerX963.copyOf()).let { done(it, if (it == null) SignTrouble.Failed else null) }
            }
            override fun stop() = Unit
            override fun forget() = Unit
        }
        val keys = EnclaveVaultKeys(vault, words)
        // What goes wrong while it is made comes back as itself, and never goes through Swift.
        assertContentEquals(data + data, keys.release(data, Confirm.Vault(VaultStep.Approve, "Example shop")) { it + it })
        assertEquals(Say.VaultBroken, assertFailsWith<NoticeException> { keys.release(data, Confirm.Vault(VaultStep.Approve, "Example shop")) { throw NoticeException(Say.VaultBroken) } }.say)
        assertEquals(listOf("Save an item", "Save an item"), told)
        told.clear()
        assertContentEquals(data, keys.agree(data, Confirm.Vault(VaultStep.Show, "Example shop")))
        assertFailsWith<KeyGone> { keys.agree(data, Confirm.Vault(VaultStep.Show, "Example shop")) }
        assertEquals(listOf("Save an item", "Save an item"), told)
        assertEquals(Say.KeyFailed, assertFailsWith<NoticeException> { keys.make("d_x") }.say)
    }
}
