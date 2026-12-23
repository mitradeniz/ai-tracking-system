package com.aitrackingsystem.shared

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.okhttp.OkHttp
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

actual fun httpClient(config: HttpClientConfig<*>.() -> Unit): HttpClient = HttpClient(OkHttp, config)

actual fun nowMillis(): Long = System.currentTimeMillis()

private const val SIGNING_KEY = "aitrack-device"
private const val SEALING_KEY = "aitrack-device-enc"
private const val LOCK_KEY = "aitrack-device-enc-lock"

/**
 * Deletes the phone's keys, those in "kept" too: when the person removes the phone (AppModel.leave), and never else. What was
 * closed for them cannot be opened again; the next KeystoreSigner and KeystoreCrypto make new ones.
 */
fun forgetKeystoreKeys(kept: Prefs) {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    for (alias in listOf(SIGNING_KEY, SEALING_KEY, LOCK_KEY, KeystorePersonKey.ALIAS)) store.deleteEntry(alias)
    LockedKey.forget(kept)
}

/**
 * The phone's key in the Android Keystore (hardware-backed where the phone has it). Not exportable.
 * It asks nobody: the key for what is risky is another one (KeystorePersonKey.kt).
 */
class KeystoreSigner(private val alias: String = SIGNING_KEY) : DeviceSigner {
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    init {
        if (!store.containsAlias(alias)) {
            val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            kpg.initialize(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build(),
            )
            kpg.generateKeyPair()
        }
    }

    override val requiresPerson: Boolean = false

    override fun publicKeyX963(): ByteArray {
        val pub = store.getCertificate(alias).publicKey as ECPublicKey
        return byteArrayOf(4) + fixed(pub.w.affineX) + fixed(pub.w.affineY)
    }

    override fun sign(data: ByteArray): ByteArray {
        val key = store.getKey(alias, null) as PrivateKey
        return Signature.getInstance("SHA256withECDSA").run {
            initSign(key)
            update(data)
            sign() // DER; EnvelopeSigner converts it
        }
    }

    private fun fixed(n: BigInteger): ByteArray {
        val b = n.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
        return ByteArray(32 - b.size) + b
    }
}

/**
 * The phone's encryption key, another key than the one it signs with.
 *
 * Android 13 and newer: in the Android Keystore too. On Android 12 it must not be there: its Keystore takes one of its 15
 * places for each agreement with such a key and never gives it back (KeyMintDevice::begin in Android 12's km_compat.cpp,
 * on phones with a Keymaster of before KeyMint). When they are used up, no app on the phone can use its keys until
 * the phone is restarted. So there the key is with the app, closed with an AES key that is in the Keystore; that one's uses
 * give their place back.
 */
class KeystoreCrypto(private val kept: Prefs, private val alias: String = SEALING_KEY) : JcaCrypto() {
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val locked: LockedKey? = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) lockedKey() else null

    init {
        if (locked == null && !store.containsAlias(alias)) {
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
                initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_AGREE_KEY).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1")).build())
                generateKeyPair()
            }
        }
    }

    private fun lockedKey(): LockedKey {
        if (!store.containsAlias(LOCK_KEY)) {
            LockedKey.forget(kept) // Closed with a lock that is gone.
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(
                    KeyGenParameterSpec.Builder(LOCK_KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setKeySize(256)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build(),
                )
                generateKey()
            }
        }
        return LockedKey(kept) { store.getKey(LOCK_KEY, null) as SecretKey }
    }

    override fun encPublicKeyX963(): ByteArray = locked?.publicX963 ?: x963(store.getCertificate(alias).publicKey as ECPublicKey)

    override fun agree(peerX963: ByteArray): ByteArray =
        locked?.use { agreeWith(it, peerX963, null) } ?: agreeWith(store.getKey(alias, null) as PrivateKey, peerX963, "AndroidKeyStore")
}

/** SharedPreferences for the hub address and the phone's name (no secrets). */
class AndroidPrefs(context: Context) : Prefs {
    private val p = context.getSharedPreferences("aitrack", Context.MODE_PRIVATE)
    override fun get(key: String): String? = p.getString(key, null)
    override fun set(key: String, value: String?) {
        p.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()
    }
}
