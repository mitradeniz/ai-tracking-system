package com.aitrackingsystem.shared

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** The phone's keys in the Secure Enclave. Written in Swift (iosApp/PhoneKeys.swift): CryptoKit is there only. */
interface PhoneKeys {
    /** There were keys when the app started. */
    val found: Boolean

    /** They are in the Secure Enclave. Not so on the simulator, which only plays it. */
    val hardware: Boolean

    /** Makes them when there are none. Null: the phone does not give them now. */
    fun signer(): DeviceSigner?
    fun crypto(): DeviceCrypto?
    fun person(): EnclaveKey

    /** Deletes all of them. */
    fun forget()
}

/** Why the key that asks for the person did not sign. */
enum class SignTrouble { NotConfirmed, Locked, KeyGone, Failed }

/** The key that asks for the person, as Swift can write it: without suspend, and without exceptions. */
interface EnclaveKey {
    fun able(): Biometry
    fun publicKeyX963(): ByteArray?

    /** False: the phone did not make one. */
    fun make(): Boolean

    /** "reason": what the system's dialog shows, where it shows something. "done" is called once, on any thread, with one of both. */
    fun sign(data: ByteArray, reason: String, cancel: String, done: (ByteArray?, SignTrouble?) -> Unit)

    /** Closes the dialog. */
    fun stop()
    fun forget()
}

/**
 * The phone's key that asks for Face ID or Touch ID at each signature. Face ID's own dialog says nothing of what is signed, and a
 * glance is enough for it: so whatever comes from elsewhere is shown whole on a page of the app before, where the person goes on
 * with a tap. "reader": that page.
 */
class EnclavePersonKey(private val key: EnclaveKey, private val reader: Reader, private val words: suspend (Confirm) -> PersonWords) : PersonKey {
    /** What was read last, for the one signature after it. */
    private var wasRead: PersonWords? = null

    override fun able(): Biometry = key.able()
    override fun publicKeyX963(): ByteArray? = key.publicKeyX963()
    override fun make() {
        if (!key.make()) throw NoticeException(Say.KeyFailed)
    }

    override suspend fun show(what: Confirm) {
        wasRead = null
        val all = words(what)
        if (all.own) return
        reader.read(all)
        wasRead = all
    }

    override suspend fun sign(data: ByteArray, what: Confirm): ByteArray {
        val all = words(what)
        if (!all.own && wasRead != all) show(what)
        wasRead = null
        // Touch ID's dialog has room for a few lines, and cuts by itself: all of it was read.
        val reason = listOfNotNull(all.title, all.subtitle, all.lead).joinToString("\n")
        return suspendCancellableCoroutine { waiting ->
            waiting.invokeOnCancellation { key.stop() }
            key.sign(data, reason, all.cancel) { signature, trouble ->
                if (waiting.isActive) {
                    if (signature != null) waiting.resume(signature) else waiting.resumeWithException(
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

    override fun forget() = key.forget()
}

/**
 * Keys and settings belong together. The Keychain keeps the keys when the app is deleted, and a backup brings the settings to a new
 * phone without them: one without the other is an old phone's half, and both begin anew.
 */
fun beginTogether(keys: PhoneKeys, prefs: IosPrefs, last: FilePrefs) {
    if (keys.found && prefs.get(TOGETHER) != null) return
    keys.forget()
    prefs.clear()
    last.clear()
    prefs.set(TOGETHER, "1")
}

private const val TOGETHER = "keys"
