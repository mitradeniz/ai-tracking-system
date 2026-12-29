package com.aitrackingsystem.shared

import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyPermanentlyInvalidatedException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.security.UnrecoverableKeyException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// What the keys that ask for the person have in common: the one that signs (KeystorePersonKey) and those of the vault (KeystoreVaultKeys).

internal fun biometryOf(context: Context): Biometry = when (context.getSystemService(BiometricManager::class.java).canAuthenticate(BIOMETRIC_STRONG)) {
    BiometricManager.BIOMETRIC_SUCCESS -> Biometry.Ready
    BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> Biometry.NotSetUp
    else -> Biometry.None
}

/** What the key store cannot do is said as such, not as a missing connection. */
internal inline fun <T> kept(work: () -> T): T = try {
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

/** Says what is asked: in the system's dialog, and whole on a page before it when the dialog has no room for it. */
internal class Telling(private val context: Context, private val reader: Reader, private val read: suspend () -> String, private val words: suspend (Confirm) -> PersonWords) {
    /** Those between were not looked at: counted as the one with less. */
    private val room = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) Room.Lines else Room.Line

    /** What was read whole last, for the one signature after it. */
    private var wasRead: PersonWords? = null

    suspend fun show(what: Confirm) {
        wasRead = null
        val all = words(what)
        if (all.fits(context.resources.configuration.fontScale, room)) return
        reader.read(all)
        wasRead = all
    }

    /** For the dialog: all of it, or what is left to say when it was read. Never cut without having been read. */
    suspend fun said(what: Confirm): PersonWords {
        val all = words(what)
        if (all.fits(context.resources.configuration.fontScale, room)) return all
        if (wasRead != all) show(what)
        wasRead = null
        return all.short(read(), room)
    }
}

/** The system's dialog, which unlocks one use of the key in "crypto". */
internal suspend fun askPerson(context: Context, says: PersonWords, crypto: BiometricPrompt.CryptoObject): BiometricPrompt.CryptoObject = withContext(Dispatchers.Main) {
    suspendCancellableCoroutine { waiting ->
        val stop = CancellationSignal()
        waiting.invokeOnCancellation { stop.cancel() }
        fun not(why: Say) {
            if (waiting.isActive) waiting.resumeWithException(NoticeException(why))
        }
        BiometricPrompt.Builder(context)
            .setTitle(says.title)
            .apply {
                val room = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) Room.Lines else Room.Line
                says.subtitle?.let { setSubtitle(it) }
                says.body(room)?.let { setDescription(it) }
            }
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            // A face is not enough by looking at the phone: the person says yes as well.
            .setConfirmationRequired(true)
            .setNegativeButton(says.cancel, context.mainExecutor) { _, _ -> not(Say.NotConfirmed) }
            .build()
            .authenticate(
                crypto, stop, context.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val opened = result.cryptoObject ?: return not(Say.NotConfirmed)
                        if (waiting.isActive) waiting.resume(opened)
                    }

                    // One finger that is not known: the dialog says so, and asks on.
                    override fun onAuthenticationError(code: Int, text: CharSequence?) =
                        not(if (code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT || code == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT) Say.FingerLocked else Say.NotConfirmed)
                },
            )
    }
}
