package com.aitrackingsystem.shared

import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * An encryption key (P-256) kept as a text in "kept", closed with "lock" (AES-GCM). The lock may live where nobody can
 * read it, as in the Android Keystore; this key is in the app's memory while it is used, and only then.
 */
class LockedKey(private val kept: Prefs, private val lock: () -> SecretKey) {
    init {
        if (!isIn(kept)) make()
    }

    val publicX963: ByteArray get() = Base64Url.decode(checkNotNull(kept.get(PUBLIC)) { "the encryption key is gone" })

    fun <T> use(block: (PrivateKey) -> T): T {
        val closed = Base64Url.decode(checkNotNull(kept.get(CLOSED)) { "the encryption key is gone" })
        val plain = Cipher.getInstance(AES).run {
            init(Cipher.DECRYPT_MODE, lock(), GCMParameterSpec(128, closed, 0, NONCE))
            updateAAD(publicX963)
            doFinal(closed, NONCE, closed.size - NONCE)
        }
        try {
            return block(KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(plain)))
        } finally {
            plain.fill(0)
        }
    }

    private fun make() {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val public = x963Of(pair.public as ECPublicKey)
        val plain = pair.private.encoded
        // The nonce is the cipher's own: the Android Keystore takes none from outside.
        val closed = Cipher.getInstance(AES).run {
            init(Cipher.ENCRYPT_MODE, lock())
            check(iv.size == NONCE) { "a nonce of ${iv.size} bytes" }
            updateAAD(public)
            iv + doFinal(plain)
        }
        plain.fill(0)
        for ((name, value) in listOf(PUBLIC to Base64Url.encode(public), CLOSED to Base64Url.encode(closed))) {
            kept.set(name, value)
            check(kept.get(name) == value) { "the encryption key could not be kept" }
        }
    }

    companion object {
        private const val AES = "AES/GCM/NoPadding"
        private const val NONCE = 12
        private const val PUBLIC = "sealing.public"
        private const val CLOSED = "sealing.closed"

        fun isIn(kept: Prefs): Boolean = kept.get(PUBLIC) != null && kept.get(CLOSED) != null

        /** Its texts deleted; the next one makes a new key. */
        fun forget(kept: Prefs) = listOf(CLOSED, PUBLIC).forEach { kept.set(it, null) }
    }
}
