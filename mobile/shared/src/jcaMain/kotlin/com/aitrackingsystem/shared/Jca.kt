package com.aitrackingsystem.shared

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The part of DeviceCrypto that Android and the JVM share (this folder is a source of both). */
abstract class JcaCrypto : DeviceCrypto {
    private val secureRandom = SecureRandom()

    override fun random(size: Int): ByteArray = ByteArray(size).also { secureRandom.nextBytes(it) }

    private fun newPair(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), secureRandom) }.generateKeyPair()

    override fun looseKey(): LooseKey = newPair().let { LooseKey(fixed((it.private as ECPrivateKey).s), x963(it.public as ECPublicKey)) }

    private fun loose(half: ByteArray): PrivateKey = KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, half), P256))

    override fun looseAgree(half: ByteArray, peerX963: ByteArray): ByteArray = agreeWith(loose(half), peerX963, null)

    override fun looseSign(half: ByteArray, data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run {
        initSign(loose(half))
        update(data)
        sign()
    }

    override fun ephemeral(peerX963: ByteArray): EphemeralAgreement {
        val pair = newPair()
        return EphemeralAgreement(x963(pair.public as ECPublicKey), agreeWith(pair.private, peerX963, null))
    }

    override fun aesGcmSeal(key: ByteArray, nonce: ByteArray, aad: ByteArray, plain: ByteArray): ByteArray = aes(Cipher.ENCRYPT_MODE, key, nonce, aad).doFinal(plain)

    override fun aesGcmOpen(key: ByteArray, nonce: ByteArray, aad: ByteArray, cipher: ByteArray): ByteArray? = try {
        aes(Cipher.DECRYPT_MODE, key, nonce, aad).doFinal(cipher)
    } catch (e: GeneralSecurityException) {
        null
    }

    private fun aes(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray): Cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        updateAAD(aad)
    }

    override fun verify(publicX963: ByteArray, data: ByteArray, signature: ByteArray): Boolean = try {
        signature.size == 64 && Signature.getInstance("SHA256withECDSA").run {
            initVerify(ecPublicKey(publicX963))
            update(data)
            verify(rawToDer(signature))
        }
    } catch (e: GeneralSecurityException) {
        false
    }

    /** ECDH; "provider" when the private key lives in one (the Android Keystore). */
    protected fun agreeWith(private: PrivateKey, peerX963: ByteArray, provider: String?): ByteArray {
        val a = if (provider == null) KeyAgreement.getInstance("ECDH") else KeyAgreement.getInstance("ECDH", provider)
        a.init(private)
        a.doPhase(ecPublicKey(peerX963), true)
        return a.generateSecret()
    }

    protected fun x963(key: ECPublicKey): ByteArray = x963Of(key)

    private fun rawToDer(raw: ByteArray): ByteArray {
        fun integer(from: Int): ByteArray {
            val b = BigInteger(1, raw.copyOfRange(from, from + 32)).toByteArray()
            return byteArrayOf(2, b.size.toByte()) + b
        }
        val body = integer(0) + integer(32)
        return byteArrayOf(0x30, body.size.toByte()) + body
    }
}

private val TWO = BigInteger.valueOf(2)
private val THREE = BigInteger.valueOf(3)
private val P256: ECParameterSpec = AlgorithmParameters.getInstance("EC").run {
    init(ECGenParameterSpec("secp256r1"))
    getParameterSpec(ECParameterSpec::class.java)
}

/** The key at this point; GeneralSecurityException when it is none. */
internal fun ecPublicKey(x963: ByteArray): ECPublicKey {
    require(x963.size == 65 && x963[0] == 4.toByte()) { "not an uncompressed P-256 point" }
    val point = ECPoint(BigInteger(1, x963.copyOfRange(1, 33)), BigInteger(1, x963.copyOfRange(33, 65)))
    if (!onCurve(point)) throw GeneralSecurityException("not a point on P-256")
    return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, P256)) as ECPublicKey
}

/** Checked here, whatever the provider does: agreeing with a point off the curve gives the key away. */
private fun onCurve(p: ECPoint): Boolean {
    val field = (P256.curve.field as java.security.spec.ECFieldFp).p
    val x = p.affineX
    val y = p.affineY
    if (x >= field || y >= field) return false
    return y.modPow(TWO, field) == (x.modPow(THREE, field) + P256.curve.a * x + P256.curve.b).mod(field)
}

private fun fixed(n: BigInteger): ByteArray {
    val b = n.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
    return ByteArray(32 - b.size) + b
}

/** A P-256 public key as an uncompressed point: 4, x, y. */
internal fun x963Of(key: ECPublicKey): ByteArray = byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)
