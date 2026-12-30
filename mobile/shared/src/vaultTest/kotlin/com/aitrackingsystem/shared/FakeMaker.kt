package com.aitrackingsystem.shared

import java.io.ByteArrayOutputStream
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** A phone maker that is made up: it vouches for keys as Android does (KeyDescription), with a root of its own that is none of Google's. */
class FakeMaker(rsa: Boolean = false) {
    private val rootKey: KeyPair = if (rsa) KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair() else pair("secp384r1")
    private val between: KeyPair = pair("secp256r1")
    private val how = if (rsa) CertSign.RsaSha256 else CertSign.EcSha384
    val root: String = Sha256.digest(rootKey.public.encoded).joinToString("") { "%02x".format(it) }
    private val above = listOf(cert("batch", "root", between.public.encoded, rootKey, how, true, null), cert("root", "root", rootKey.public.encoded, rootKey, how, true, null))

    /** What a certificate says; each can be made wrong. */
    data class Says(
        val question: ByteArray, val purpose: Int, val seconds: Int?, val level: Int = 1, val locked: Boolean = true, val boot: Int = 0, val finger: Int? = 2, val noAuth: Boolean = false,
        val onBody: Boolean = false, val origin: Int = 0, val app: String = KeyProofs.APP, val signer: ByteArray = ByteArray(32) { 7 }, val more: List<String> = emptyList(),
    )

    fun says(use: ProvenKey, by: String? = null) = Says(use.question(by), if (use == ProvenKey.Open) 6 else 2, if (use == ProvenKey.Release) 5 else null)

    fun chain(key: Jwk, says: Says?): List<String> = (listOf(cert("key", "batch", P256 + x963Of(key), between, CertSign.EcSha256, false, says?.let(::description))) + above).map(Base64Url::encode)

    fun proof(strong: Jwk, open: Jwk, release: Jwk): VaultProof = deviceId(strong).let { by ->
        VaultProof(jwk = chain(strong, says(ProvenKey.Strong)), release = chain(release, says(ProvenKey.Release, by)), open = chain(open, says(ProvenKey.Open, by)))
    }

    /** With a proven key somebody signs a certificate for another one. "from": that key and its chain. */
    fun forged(key: Jwk, says: Says, from: KeyPair, chain: List<String>): List<String> =
        listOf(Base64Url.encode(cert("forged", "key", P256 + x963Of(key), from, CertSign.EcSha256, true, description(says)))) + chain

    companion object {
        private val P256 = bytes("3059301306072a8648ce3d020106082a8648ce3d030107034200")
        fun pair(curve: String): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec(curve)) }.generateKeyPair()
        private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

        private fun der(tag: String, vararg parts: ByteArray): ByteArray = ByteArrayOutputStream().apply {
            write(bytes(tag))
            val all = parts.fold(ByteArray(0)) { a, b -> a + b }
            if (all.size < 0x80) write(all.size) else if (all.size < 0x100) { write(0x81); write(all.size) } else { write(0x82); write(all.size shr 8); write(all.size) }
            write(all)
        }.toByteArray()

        private fun int(n: Int) = der("02", n.toBigInteger().toByteArray())
        private fun name(n: String) = der("30", der("31", der("30", bytes("0603550403"), der("0c", n.encodeToByteArray()))))
        private fun field(n: Int, value: ByteArray) = der(if (n < 31) "%02x".format(0xa0 or n) else "bf%02x%02x".format(0x80 or (n shr 7), n and 0x7f), value)
        private val nothing = bytes("0500")
        private fun yes(b: Boolean) = der("01", byteArrayOf(if (b) -1 else 0))

        private fun description(s: Says): ByteArray = der(
            "30", int(400), der("0a", byteArrayOf(s.level.toByte())), int(400), der("0a", byteArrayOf(s.level.toByte())), der("04", s.question), der("04"),
            der("30", field(701, int(1)), field(709, der("04", der("30", der("31", *(listOf(s.app) + s.more).map { der("30", der("04", it.encodeToByteArray()), int(1)) }.toTypedArray()), der("31", der("04", s.signer)))))),
            der("30", field(1, der("31", int(s.purpose))), field(2, int(3)), if (s.noAuth) field(503, nothing) else ByteArray(0), s.finger?.let { field(504, int(it)) } ?: ByteArray(0),
                s.seconds?.let { field(505, int(it)) } ?: ByteArray(0), if (s.onBody) field(506, nothing) else ByteArray(0), field(702, int(s.origin)),
                field(704, der("30", der("04", ByteArray(32)), yes(s.locked), der("0a", byteArrayOf(s.boot.toByte())), der("04", ByteArray(32))))),
        )

        private fun cert(subject: String, issuer: String, spki: ByteArray, by: KeyPair, how: CertSign, issues: Boolean, says: ByteArray?): ByteArray {
            val alg = when (how) {
                CertSign.RsaSha256 -> der("30", bytes("06092a864886f70d01010b"), nothing)
                CertSign.EcSha256 -> der("30", bytes("06082a8648ce3d040302"))
                CertSign.EcSha384 -> der("30", bytes("06082a8648ce3d040303"))
            }
            val more = listOfNotNull(
                if (issues) der("30", bytes("0603551d13"), yes(true), der("04", der("30", yes(true)))) else null,
                says?.let { der("30", bytes("060a2b06010401d679020111"), der("04", it)) },
            )
            val body = der(
                "30", der("a0", int(2)), int(1), alg, name(issuer), der("30", der("17", "250101000000Z".encodeToByteArray()), der("17", "450101000000Z".encodeToByteArray())), name(subject), spki,
                if (more.isEmpty()) ByteArray(0) else der("a3", der("30", *more.toTypedArray())),
            )
            val sig = Signature.getInstance(when (how) { CertSign.RsaSha256 -> "SHA256withRSA"; CertSign.EcSha256 -> "SHA256withECDSA"; CertSign.EcSha384 -> "SHA384withECDSA" }).run {
                initSign(by.private)
                update(body)
                sign()
            }
            return der("30", body, alg, der("03", byteArrayOf(0) + sig))
        }
    }
}
