package com.aitrackingsystem.shared

import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import javax.crypto.SecretKey

/** The keys for what is closed that a phone's Keystore holds. A test stands in for the Android Keystore. */
interface SealingKeys {
    /** Whether the Keystore can be asked to agree with a key as often as one likes: from Android 13 on (KeystoreCrypto says why). */
    val agrees: Boolean

    /** The key that closes a LockedKey; null when there is none. */
    fun lock(): SecretKey?
    fun makeLock()

    /** The encryption key that lives in the Keystore itself; null when there is none. */
    fun public(): ECPublicKey?
    fun private(): PrivateKey
    fun make()

    /** The security provider that "private" needs; null: any. */
    val provider: String?
}

/**
 * The phone's encryption key: in the Keystore, or with the app and closed (LockedKey) where the Keystore cannot be asked to
 * agree.
 *
 * A phone that was updated from Android 12 goes on with the key it has with the app. Computers keep the first encryption key
 * they note for a phone: with a new one it could open nothing that is closed for it, and nobody would see why. The key moves to
 * the Keystore when the person removes the phone and pairs it again.
 */
open class PhoneCrypto(kept: Prefs, private val keys: SealingKeys) : JcaCrypto() {
    private val locked: LockedKey? = if (!keys.agrees || (LockedKey.isIn(kept) && keys.lock() != null)) lockedKey(kept) else null

    init {
        if (locked == null && keys.public() == null) keys.make()
    }

    private fun lockedKey(kept: Prefs): LockedKey {
        if (keys.lock() == null) {
            LockedKey.forget(kept) // Closed with a lock that is gone.
            keys.makeLock()
        }
        return LockedKey(kept) { checkNotNull(keys.lock()) { "the lock of the encryption key is gone" } }
    }

    override fun encPublicKeyX963(): ByteArray = locked?.publicX963 ?: x963(checkNotNull(keys.public()) { "the encryption key is gone" })

    override fun agree(peerX963: ByteArray): ByteArray =
        locked?.use { agreeWith(it, peerX963, null) } ?: agreeWith(keys.private(), peerX963, keys.provider)
}
