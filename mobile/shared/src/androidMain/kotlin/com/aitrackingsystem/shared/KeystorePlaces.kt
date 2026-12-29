package com.aitrackingsystem.shared

import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.Key
import java.security.KeyFactory
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException

/** What the Android Keystore says of a key (KeyInfo.securityLevel). */
fun keyPlaceOf(securityLevel: Int): KeyPlace = when (securityLevel) {
    KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT, KeyProperties.SECURITY_LEVEL_STRONGBOX, KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE -> KeyPlace.Hardware
    KeyProperties.SECURITY_LEVEL_SOFTWARE -> KeyPlace.Software
    else -> KeyPlace.Unknown
}

/**
 * Where this phone's keys are; only looks, and uses none of them. The two kinds can differ: a phone whose key hardware is older than
 * KeyMint signs in it, but Android opens in software for it. "kept": as for KeystoreCrypto; a key that is in there is in the app's memory while it is used.
 */
fun keystorePlaces(kept: Prefs): KeyPlaces {
    val store = runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }.getOrNull()
    fun place(alias: String): KeyPlace? {
        val key: Key = runCatching { store?.getKey(alias, null) }.getOrElse { return KeyPlace.Unknown } ?: return null
        return runCatching { keyPlaceOf(KeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key as PrivateKey, KeyInfo::class.java).securityLevel) }.getOrDefault(KeyPlace.Unknown)
    }
    val signs = listOfNotNull(place(SIGNING_KEY), place(KeystorePersonKey.ALIAS))
    return KeyPlaces(
        signs = listOf(KeyPlace.Software, KeyPlace.Unknown, KeyPlace.Hardware).find { it in signs } ?: KeyPlace.Unknown,
        opens = if (LockedKey.isIn(kept)) KeyPlace.Software else place(SEALING_KEY) ?: KeyPlace.Unknown,
    )
}

/**
 * Makes a key that the phone's maker vouches for ([KeyProofs]). Where the phone cannot do that now (it may have to fetch something from
 * its maker for it) the key is made without: it is as good, and only cannot be proven to another phone.
 */
internal fun vouched(question: ByteArray, make: (question: ByteArray?) -> Unit) = try {
    make(question)
} catch (e: ProviderException) {
    make(null)
}

/** The certificates of a key that was made so; null: it only has the one that it signed itself. */
internal fun KeyStore.vouchedChain(alias: String): List<ByteArray>? = runCatching { getCertificateChain(alias)?.map { it.encoded } }.getOrNull()?.takeIf { it.size > 1 }
