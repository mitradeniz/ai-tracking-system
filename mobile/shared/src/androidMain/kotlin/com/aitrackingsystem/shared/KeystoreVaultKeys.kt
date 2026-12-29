package com.aitrackingsystem.shared

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.KeyAgreement

/**
 * The vault's keys in the Android Keystore. The one that opens is unlocked by the system's dialog for one single ECDH: that takes a
 * CryptoObject with a KeyAgreement, which Android has since 36.1. "allowSoft": also where the Keystore has no hardware behind it; only
 * the debug build on an emulator says so.
 */
class KeystoreVaultKeys(private val context: Context, reader: Reader, read: suspend () -> String, private val allowSoft: Boolean = false, words: suspend (Confirm) -> PersonWords) : VaultKeys {
    private val telling = Telling(context, reader, read, words)
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun able(): VaultAble = if (!asksEachTime()) VaultAble.TooOld else when (biometryOf(context)) {
        Biometry.Ready -> VaultAble.Ready
        Biometry.NotSetUp -> VaultAble.NoFinger
        Biometry.None -> VaultAble.None
    }

    override val soft: Boolean get() = allowSoft && listOf(OPEN, RELEASE).any { store.containsAlias(it) && !inHardware(it) }

    override fun openX963(): ByteArray? = public(OPEN)
    override fun releaseX963(): ByteArray? = public(RELEASE)
    private fun public(alias: String) = (store.getCertificate(alias)?.publicKey as? ECPublicKey)?.let(::x963Of)

    private fun inHardware(alias: String): Boolean = runCatching {
        val key = store.getKey(alias, null) as PrivateKey
        keyPlaceOf(KeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java).securityLevel) == KeyPlace.Hardware
    }.getOrDefault(false)

    override val proves = true

    override val signers: Set<String>? get() = runCatching {
        val from = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo!!
        from.apkContentsSigners.map { s -> Sha256.digest(s.toByteArray()).joinToString("") { "%02x".format(it) } }.toSet()
    }.getOrNull()

    override fun chain(use: ProvenKey): List<ByteArray>? = store.vouchedChain(if (use == ProvenKey.Open) OPEN else RELEASE)

    override fun make(by: String) = kept {
        forget()
        // 0: each use on its own. The other may be used for a moment after a finger, as it lets go nothing but the secret of a request.
        vouched(ProvenKey.Open.question(by)) { made(OPEN, KeyProperties.PURPOSE_AGREE_KEY, 0, it) }
        vouched(ProvenKey.Release.question(by)) { made(RELEASE, KeyProperties.PURPOSE_SIGN, 5, it) }
        if (!allowSoft && !(inHardware(OPEN) && inHardware(RELEASE))) {
            forget()
            throw NoticeException(Say.VaultSoftKey)
        }
    }

    private fun made(alias: String, purpose: Int, seconds: Int, question: ByteArray?) {
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
            initialize(
                KeyGenParameterSpec.Builder(alias, purpose)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .apply { if (purpose == KeyProperties.PURPOSE_SIGN) setDigests(KeyProperties.DIGEST_SHA256) }
                    .setUserAuthenticationRequired(true)
                    .setUserAuthenticationParameters(seconds, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    .setInvalidatedByBiometricEnrollment(true)
                    .setAttestationChallenge(question)
                    .build(),
            )
            generateKeyPair()
        }
    }

    override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray {
        if (!asksEachTime()) throw NoticeException(Say.KeyFailed)
        val agreement = KeyAgreement.getInstance("ECDH", "AndroidKeyStore")
        kept { agreement.init(store.getKey(OPEN, null) as? PrivateKey ?: throw KeyGone()) }
        val unlocked = askPerson(context, telling.said(what), BiometricPrompt.CryptoObject(agreement)).keyAgreement ?: throw NoticeException(Say.KeyFailed)
        return kept {
            unlocked.doPhase(ecPublicKey(peerX963), true)
            unlocked.generateSecret()
        }
    }

    /** The finger that unlocks the one ECDH also lets the other key sign, for the few seconds after it: "make" says so for that key. */
    override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (shared: ByteArray) -> ByteArray): ByteArray {
        val shared = agree(peerX963, what)
        val data = try {
            payload(shared)
        } finally {
            shared.fill(0)
        }
        return kept {
            Signature.getInstance("SHA256withECDSA").run {
                initSign(store.getKey(RELEASE, null) as? PrivateKey ?: throw KeyGone())
                update(data)
                sign()
            }
        }
    }

    override fun forget() = listOf(OPEN, RELEASE).forEach { store.deleteEntry(it) }

    internal companion object {
        const val OPEN = "aitrack-vault-open"
        const val RELEASE = "aitrack-vault-release"

        fun asksEachTime(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && Build.VERSION.SDK_INT_FULL >= Build.VERSION_CODES_FULL.BAKLAVA_1
    }
}
