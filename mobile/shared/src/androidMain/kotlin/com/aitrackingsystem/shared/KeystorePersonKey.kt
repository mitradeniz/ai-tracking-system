package com.aitrackingsystem.shared

import android.content.Context
import android.hardware.biometrics.BiometricPrompt
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

/**
 * The key that asks for the person, in the Android Keystore. The Keystore itself, not this app, refuses a signature without a
 * fingerprint (or a face Android counts as safe, "class 3") for exactly that signature: the dialog unlocks one use of the key,
 * for the data given with it. The phone's PIN does not do. A fingerprint added later ends the key, so whoever knows the PIN
 * cannot add theirs and sign with it. "reader": where all of it is read when the system's dialog has no room for it; "read"
 * says in the dialog that this was done.
 */
class KeystorePersonKey(
    private val context: Context,
    reader: Reader,
    read: suspend () -> String,
    private val alias: String = ALIAS,
    words: suspend (Confirm) -> PersonWords,
) : PersonKey {
    private val telling = Telling(context, reader, read, words)
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun able(): Biometry = biometryOf(context)

    override fun publicKeyX963(): ByteArray? = (store.getCertificate(alias)?.publicKey as? ECPublicKey)?.let(::x963Of)

    override fun make() = kept {
        store.deleteEntry(alias)
        vouched(ProvenKey.Strong.question()) { question ->
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
                initialize(
                    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .setUserAuthenticationRequired(true)
                        // 0: each use on its own, not for some seconds after one.
                        .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                        .setInvalidatedByBiometricEnrollment(true)
                        .setAttestationChallenge(question)
                        .build(),
                )
                generateKeyPair()
            }
        }
    }

    override fun chain(): List<ByteArray>? = store.vouchedChain(alias)

    override suspend fun sign(data: ByteArray, what: Confirm): ByteArray {
        val signature = Signature.getInstance("SHA256withECDSA")
        kept { signature.initSign(store.getKey(alias, null) as? PrivateKey ?: throw KeyGone()) }
        val says = telling.said(what)
        val unlocked = askPerson(context, says, BiometricPrompt.CryptoObject(signature)).signature!!
        return kept {
            unlocked.update(data)
            unlocked.sign()
        }
    }

    override suspend fun show(what: Confirm) = telling.show(what)

    override fun forget() = store.deleteEntry(alias)

    internal companion object {
        const val ALIAS = "aitrack-device-person"
    }
}
