package com.aitrackingsystem.shared

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.security.GeneralSecurityException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.UnrecoverableKeyException
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** What the system's dialog says, in the app's language. */
class PersonWords(val title: String, val subtitle: String?, val text: String?, val cancel: String)

/**
 * The key that asks for the person, in the Android Keystore. The Keystore itself, not this app, refuses a signature without a
 * fingerprint (or a face Android counts as safe, "class 3") for exactly that signature: the dialog unlocks one use of the key,
 * for the data given with it. The phone's PIN does not do. A fingerprint added later ends the key, so whoever knows the PIN
 * cannot add theirs and sign with it.
 */
class KeystorePersonKey(private val context: Context, private val words: suspend (Confirm) -> PersonWords) : PersonKey {
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun able(): Biometry = when (context.getSystemService(BiometricManager::class.java).canAuthenticate(BIOMETRIC_STRONG)) {
        BiometricManager.BIOMETRIC_SUCCESS -> Biometry.Ready
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> Biometry.NotSetUp
        else -> Biometry.None
    }

    override fun publicKeyX963(): ByteArray? = (store.getCertificate(ALIAS)?.publicKey as? ECPublicKey)?.let(::x963Of)

    override fun make() = kept {
        store.deleteEntry(ALIAS)
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
            initialize(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setUserAuthenticationRequired(true)
                    // 0: each use on its own, not for some seconds after one.
                    .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    .setInvalidatedByBiometricEnrollment(true)
                    .build(),
            )
            generateKeyPair()
            Unit
        }
    }

    /** What the key store cannot do is said as such, not as a missing connection. */
    private inline fun <T> kept(work: () -> T): T = try {
        work()
    } catch (e: KeyPermanentlyInvalidatedException) {
        throw KeyGone()
    } catch (e: UnrecoverableKeyException) {
        throw KeyGone()
    } catch (e: GeneralSecurityException) {
        throw NoticeException(Say.KeyFailed)
    } catch (e: ProviderException) {
        throw NoticeException(Say.KeyFailed)
    }

    override suspend fun sign(data: ByteArray, what: Confirm): ByteArray {
        val signature = Signature.getInstance("SHA256withECDSA")
        kept { signature.initSign(store.getKey(ALIAS, null) as? PrivateKey ?: throw KeyGone()) }
        val says = words(what)
        val unlocked = withContext(Dispatchers.Main) { ask(says, signature) }
        return kept {
            unlocked.update(data)
            unlocked.sign()
        }
    }

    private suspend fun ask(says: PersonWords, signature: Signature): Signature = suspendCancellableCoroutine { waiting ->
        val stop = CancellationSignal()
        waiting.invokeOnCancellation { stop.cancel() }
        fun not(why: Say) {
            if (waiting.isActive) waiting.resumeWithException(NoticeException(why))
        }
        BiometricPrompt.Builder(context)
            .setTitle(says.title)
            .apply {
                says.subtitle?.let { setSubtitle(it) }
                says.text?.let { setDescription(it) }
            }
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            // A face is not enough by looking at the phone: the person says yes as well.
            .setConfirmationRequired(true)
            .setNegativeButton(says.cancel, context.mainExecutor) { _, _ -> not(Say.NotConfirmed) }
            .build()
            .authenticate(
                BiometricPrompt.CryptoObject(signature), stop, context.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val opened = result.cryptoObject?.signature ?: return not(Say.NotConfirmed)
                        if (waiting.isActive) waiting.resume(opened)
                    }

                    // One finger that is not known: the dialog says so, and asks on.
                    override fun onAuthenticationError(code: Int, text: CharSequence?) =
                        not(if (code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT || code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT) Say.FingerLocked else Say.NotConfirmed)
                },
            )
    }

    override fun forget() = store.deleteEntry(ALIAS)

    internal companion object {
        const val ALIAS = "aitrack-device-person"
    }
}
