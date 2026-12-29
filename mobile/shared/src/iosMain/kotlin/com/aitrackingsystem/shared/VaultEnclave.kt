package com.aitrackingsystem.shared

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** The vault's keys as Swift can write them (iosApp/VaultEnclave.swift): without suspend, and without exceptions. */
interface EnclaveVault {
    fun able(): Biometry

    /** The simulator only plays the Secure Enclave. */
    val soft: Boolean
    fun openX963(): ByteArray?
    fun releaseX963(): ByteArray?

    /** False: the phone did not make them, and none is kept. */
    fun make(): Boolean

    /** One ECDH with the key that opens. "done" is called once, on any thread, with one of both. */
    fun agree(peerX963: ByteArray, reason: String, cancel: String, done: (ByteArray?, SignTrouble?) -> Unit)

    /** The same, and with the same yes the other key signs (raw) what "payload" makes of the ECDH; null of it: nothing is signed. */
    fun release(peerX963: ByteArray, reason: String, cancel: String, payload: (ByteArray) -> ByteArray?, done: (ByteArray?, SignTrouble?) -> Unit)
    fun stop()
    fun forget()
}

/** The vault's keys in the Secure Enclave. What is asked for is this phone's own doing, so no page is read before (PersonWords.own). */
class EnclaveVaultKeys(private val key: EnclaveVault, private val words: suspend (Confirm) -> PersonWords) : VaultKeys {
    override fun able(): VaultAble = when (key.able()) {
        Biometry.Ready -> VaultAble.Ready
        Biometry.NotSetUp -> VaultAble.NoFinger
        Biometry.None -> VaultAble.None
    }
    override val soft: Boolean get() = key.soft
    override fun openX963(): ByteArray? = key.openX963()
    override fun releaseX963(): ByteArray? = key.releaseX963()
    override fun make(by: String) {
        if (!key.make()) throw NoticeException(Say.KeyFailed)
    }

    override suspend fun agree(peerX963: ByteArray, what: Confirm): ByteArray = asked(what, words(what), key::stop) { reason, cancel, done -> key.agree(peerX963, reason, cancel, done) }

    override suspend fun release(peerX963: ByteArray, what: Confirm, payload: (shared: ByteArray) -> ByteArray): ByteArray {
        // Nothing thrown may go through Swift: it would end the app.
        var wrong: Exception? = null
        val made = { shared: ByteArray ->
            try {
                payload(shared)
            } catch (e: Exception) {
                wrong = e
                null
            } finally {
                shared.fill(0)
            }
        }
        return try {
            asked(what, words(what), key::stop) { reason, cancel, done -> key.release(peerX963, reason, cancel, made, done) }
        } catch (e: NoticeException) {
            throw wrong ?: e
        }
    }

    override fun forget() = key.forget()
}

/**
 * Waits for the system's dialog. Touch ID's has room for a few lines, and cuts by itself: all of it was read, or is this phone's own.
 * iOS writes these lines into its log: of the vault it gets what is done, and not the name of the item, which the app's page shows.
 */
internal suspend fun asked(what: Confirm, words: PersonWords, stop: () -> Unit, ask: (reason: String, cancel: String, done: (ByteArray?, SignTrouble?) -> Unit) -> Unit): ByteArray {
    val reason = if (what is Confirm.Vault) words.title else listOfNotNull(words.title, words.subtitle, words.lead).joinToString("\n")
    return suspendCancellableCoroutine { waiting ->
        waiting.invokeOnCancellation { stop() }
        ask(reason, words.cancel) { bytes, trouble ->
            if (waiting.isActive) {
                if (bytes != null) waiting.resume(bytes) else waiting.resumeWithException(
                    when (trouble) {
                        SignTrouble.KeyGone -> KeyGone()
                        SignTrouble.Locked -> NoticeException(Say.FingerLocked)
                        SignTrouble.NotConfirmed -> NoticeException(Say.NotConfirmed)
                        else -> NoticeException(Say.KeyFailed)
                    },
                )
            }
        }
    }
}
