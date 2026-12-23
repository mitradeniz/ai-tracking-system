package com.aitrackingsystem.shared

import java.security.GeneralSecurityException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse

/** The encryption key of a phone with Android 12: kept closed, the same one after a restart. */
class LockedKeyTest {
    private class Kept : Prefs {
        val all = mutableMapOf<String, String>()
        override fun get(key: String) = all[key]
        override fun set(key: String, value: String?) { if (value == null) all.remove(key) else all[key] = value }
    }

    private class Crypto(private val key: LockedKey) : JcaCrypto() {
        override fun encPublicKeyX963() = key.publicX963
        override fun agree(peerX963: ByteArray) = key.use { agreeWith(it, peerX963, null) }
    }

    private fun lock(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun agreesAsTheSameKeyAfterARestart() {
        val kept = Kept()
        val lock = lock()
        val first = LockedKey(kept) { lock }
        val again = LockedKey(kept) { lock }
        assertContentEquals(first.publicX963, again.publicX963)
        val made = Crypto(first).ephemeral(first.publicX963)
        assertContentEquals(made.shared, Crypto(again).agree(made.publicX963))
    }

    @Test
    fun keepsThePrivateKeyClosed() {
        val kept = Kept()
        val lock = lock()
        val key = LockedKey(kept) { lock }
        val plain = key.use { it.encoded }
        val texts = kept.all.values.map { Base64Url.decode(it).toList() }
        assertFalse(texts.any { t -> t.windowed(plain.size).any { it == plain.toList() } })
        val other = lock()
        assertFailsWith<GeneralSecurityException> { LockedKey(kept) { other }.use { } }
    }

    @Test
    fun refusesAnotherPublicKeyBesideIt() {
        val kept = Kept()
        val lock = lock()
        LockedKey(kept) { lock }
        val stranger = Kept().also { k -> LockedKey(k) { lock } }
        kept.all["sealing.public"] = stranger.all.getValue("sealing.public")
        assertFailsWith<GeneralSecurityException> { LockedKey(kept) { lock }.use { } }
    }

    @Test
    fun makesAnotherAfterForgetting() {
        val kept = Kept()
        val lock = lock()
        val first = LockedKey(kept) { lock }.publicX963
        LockedKey.forget(kept)
        assertFalse(first.contentEquals(LockedKey(kept) { lock }.publicX963))
    }
}
