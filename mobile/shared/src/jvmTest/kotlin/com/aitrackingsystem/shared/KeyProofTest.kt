package com.aitrackingsystem.shared

import java.io.File
import java.security.interfaces.ECPublicKey
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

/** Proofs of a made-up maker, as Android writes them, and each way in which one is not to count. */
class KeyProofTest {
    private val maker = FakeMaker()
    private val signer = ByteArray(32) { 7 }
    private val checks = KeyProofs(setOf(maker.root), signers = setOf(signer.joinToString("") { "%02x".format(it) }))
    private fun key() = FakeMaker.pair("secp256r1").let { it to jwkOf(x963Of(it.public as ECPublicKey)) }
    private val strong = key()
    private val open = key().second
    private val release = key().second
    private val by = deviceId(strong.second)
    private fun of(says: FakeMaker.Says, use: ProvenKey = ProvenKey.Open, key: Jwk = open) = checks.wrong(maker.chain(key, says), key, use, by)

    @Test
    fun aMakerVouchesForAllThree() {
        val proof = maker.proof(strong.second, open, release)
        assertNull(checks.wrong(proof, strong.second, open, release))
        // This phone cannot tell with what the app has to be signed: only its name is looked at.
        assertNull(KeyProofs(setOf(maker.root)).wrong(proof, strong.second, open, release))
        val rsa = FakeMaker(rsa = true)
        assertNull(KeyProofs(setOf(rsa.root)).wrong(rsa.proof(strong.second, open, release), strong.second, open, release))
        // Of another maker, an emulator for one: its root is none of Google's.
        assertEquals(ProofProblem.Root, KeyProofs().wrong(proof, strong.second, open, release))
        assertEquals(ProofProblem.Root, checks.wrong(rsa.proof(strong.second, open, release), strong.second, open, release))
        // One right one does not carry the others.
        assertEquals(ProofProblem.Root, checks.wrong(proof.copy(release = rsa.proof(strong.second, open, release).release), strong.second, open, release))
    }

    @Test
    fun eachKeyIsProvenForItself() {
        val proof = maker.proof(strong.second, open, release)
        assertEquals(ProofProblem.Key, checks.wrong(proof, strong.second, key().second, release))
        assertEquals(ProofProblem.Key, checks.wrong(proof, strong.second, release, open))
        // The vault's keys belong to this strong key.
        val other = key().second
        assertEquals(ProofProblem.Question, checks.wrong(proof.copy(jwk = maker.chain(other, maker.says(ProvenKey.Strong))), other, open, release))
        assertEquals(ProofProblem.Question, of(maker.says(ProvenKey.Release, by)))
        assertEquals(ProofProblem.Question, of(maker.says(ProvenKey.Open, null)))
    }

    @Test
    fun whatIsSaidHasToFit() {
        val right = maker.says(ProvenKey.Open, by)
        assertNull(of(right))
        assertNull(of(right.copy(level = 2, boot = 1)))
        for ((says, why) in listOf(
            right.copy(level = 0) to ProofProblem.Level,
            right.copy(locked = false) to ProofProblem.Boot, right.copy(boot = 2) to ProofProblem.Boot, right.copy(boot = 3) to ProofProblem.Boot,
            right.copy(purpose = 2) to ProofProblem.Use, right.copy(seconds = 5) to ProofProblem.Use, right.copy(finger = 3) to ProofProblem.Use, right.copy(finger = 1) to ProofProblem.Use,
            right.copy(finger = null) to ProofProblem.Use, right.copy(noAuth = true) to ProofProblem.Use, right.copy(onBody = true) to ProofProblem.Use, right.copy(origin = 2) to ProofProblem.Use,
            right.copy(app = "com.example.other") to ProofProblem.App, right.copy(more = listOf("com.example.other")) to ProofProblem.App, right.copy(signer = ByteArray(32)) to ProofProblem.App,
        )) assertEquals(why, of(says), "$says")
        val r = maker.says(ProvenKey.Release, by)
        assertNull(of(r, ProvenKey.Release))
        for (seconds in listOf(null, 6, 300)) assertEquals(ProofProblem.Use, of(r.copy(seconds = seconds), ProvenKey.Release))
    }

    @Test
    fun theChainHasToHold() {
        val chain = maker.chain(open, maker.says(ProvenKey.Open, by))
        fun wrong(c: List<String>) = checks.wrong(c, open, ProvenKey.Open, by)
        assertNull(wrong(chain))
        assertEquals(ProofProblem.Root, wrong(FakeMaker().chain(open, maker.says(ProvenKey.Open, by))))
        for (c in listOf(emptyList(), chain.take(2), chain.drop(1).reversed(), listOf(chain[0], chain[2]), chain.map { it.dropLast(8) }, listOf("AAAA"), listOf("not base64!"))) assertEquals(ProofProblem.Chain, wrong(c), "${c.size}")
        assertEquals(ProofProblem.Chain, wrong(maker.chain(open, null)))
        // A single byte anywhere in what counts.
        val bytes = Base64Url.decode(chain[0])
        for (n in bytes.indices step 7) assertNotEquals(null, wrong(listOf(Base64Url.encode(bytes.copyOf().also { it[n] = (it[n] + 1).toByte() })) + chain.drop(1)), "byte $n")
        // Whoever has a proven key signs a certificate with it, for a key that is nowhere.
        val real = maker.chain(strong.second, maker.says(ProvenKey.Strong))
        assertEquals(ProofProblem.Chain, wrong(maker.forged(open, maker.says(ProvenKey.Open, by), strong.first, real)))
    }

    /** Chains of real phones that Google publishes for its own checker (github.com/android/keyattestation): only looked at where they were fetched. */
    @Test
    fun realChainsLeadToGoogle() {
        val dir = System.getenv("ATTEST_CHAINS")?.let(::File) ?: return
        var fits = 0
        for (f in dir.walk().filter { it.extension == "pem" }) {
            val chain = Regex("-----BEGIN CERTIFICATE-----([^-]*)-----END").findAll(f.readText()).map { Base64Url.encode(java.util.Base64.getMimeDecoder().decode(it.groupValues[1])) }.toList()
            val key = runCatching { jwkOf(x963Of((java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(Base64Url.decode(chain[0]).inputStream()).publicKey as ECPublicKey))) }.getOrNull() ?: open
            val said = KeyProofs().wrong(chain, key, ProvenKey.Strong, null)
            println("${f.relativeTo(dir)}: $said")
            if (said == ProofProblem.Question) fits++
        }
        println("$fits led to Google and only the question was another")
    }
}
