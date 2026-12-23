package com.aitrackingsystem.shared

import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** Which encryption key a phone uses: from its first start, after a restart, and after its Android was updated from 12 to 13. */
class PhoneCryptoTest {
    private class Kept : Prefs {
        val all = mutableMapOf<String, String>()
        override fun get(key: String) = all[key]
        override fun set(key: String, value: String?) { if (value == null) all.remove(key) else all[key] = value }
    }

    /** One phone: what its app keeps and its Keystore stay when Android is updated. */
    private class Phone(var android: Int) : SealingKeys {
        val kept = Kept()
        var aes: SecretKey? = null
        var pair: KeyPair? = null

        override val agrees get() = android >= 33
        override fun lock() = aes
        override fun makeLock() { aes = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey() }
        override fun public() = pair?.public as ECPublicKey?
        override fun private() = checkNotNull(pair).private
        override fun make() { pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair() }
        override val provider: String? = null

        /** The app starts. */
        fun start() = PhoneCrypto(kept, this)

        /** As forgetKeystoreKeys does when the person removes the phone. */
        fun remove() { aes = null; pair = null; LockedKey.forget(kept) }
    }

    /** What a computer closes for the key it noted is opened by the app that runs now. */
    private fun opens(noted: ByteArray, now: PhoneCrypto): Boolean {
        val computer = now.ephemeral(noted)
        return computer.shared.contentEquals(now.agree(computer.publicX963))
    }

    @Test
    fun readsOnAfterAndroid12BecameAndroid13() {
        val phone = Phone(31)
        val noted = phone.start().encPublicKeyX963()
        phone.android = 33
        repeat(2) {
            val now = phone.start()
            assertContentEquals(noted, now.encPublicKeyX963())
            assertEquals(true, opens(noted, now))
        }
        assertNull(phone.pair, "no second key is made")
    }

    @Test
    fun aNewPhoneWithAndroid13HasItsKeyInTheKeystore() {
        val phone = Phone(33)
        val noted = phone.start().encPublicKeyX963()
        assertNotNull(phone.pair)
        assertNull(phone.aes)
        assertEquals(emptyMap(), phone.kept.all)
        phone.android = 36
        val now = phone.start()
        assertContentEquals(noted, now.encPublicKeyX963())
        assertEquals(true, opens(noted, now))
    }

    @Test
    fun aPhoneThatStaysOnAndroid12KeepsItsKey() {
        val phone = Phone(31)
        val noted = phone.start().encPublicKeyX963()
        phone.android = 32
        val now = phone.start()
        assertContentEquals(noted, now.encPublicKeyX963())
        assertEquals(true, opens(noted, now))
        assertNull(phone.pair, "Android 12's Keystore is never asked to agree")
    }

    @Test
    fun removedAndPairedAgainOnAndroid13ItMovesToTheKeystore() {
        val phone = Phone(31)
        val noted = phone.start().encPublicKeyX963()
        phone.android = 33
        phone.start()
        phone.remove()
        val now = phone.start()
        assertFalse(noted.contentEquals(now.encPublicKeyX963()))
        assertNotNull(phone.pair)
        assertEquals(emptyMap(), phone.kept.all)
    }

    @Test
    fun aClosedKeyWithoutItsLockIsNotUsed() {
        for (android in listOf(31, 33)) {
            val phone = Phone(31)
            val noted = phone.start().encPublicKeyX963()
            phone.android = android
            phone.aes = null
            val now = phone.start()
            assertFalse(noted.contentEquals(now.encPublicKeyX963()))
            assertEquals(true, opens(now.encPublicKeyX963(), now))
        }
    }
}
