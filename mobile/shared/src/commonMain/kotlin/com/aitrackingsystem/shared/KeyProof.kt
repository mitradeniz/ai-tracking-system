package com.aitrackingsystem.shared

/**
 * Whether an Android phone's maker vouches for a key: Android's key attestation (docs/cloud/vault.md, "A second phone"). The phone's key
 * hardware signs a certificate that says where the key is, who may use it and which app made it; the certificates after it lead to
 * a root of Google's. An iPhone has nothing like it. It is checked here, by the phone that lets another one in, whichever it is.
 *
 * Not looked at: Google's list of revoked certificates, which would take a question to Google; and the dates, as a key goes on being
 * where it was made after the certificate for it ran out.
 */
enum class ProofProblem {
    /** It is not made of certificates that follow each other. */
    Chain,

    /** The last of them is none of Google's: an emulator, or something made up. */
    Root,

    /** It is for another key, or was not asked for by this app for this use. */
    Key, Question,

    /** The key is in software. */
    Level,

    /** It can be used without the person, in another way than this app's keys, or was brought in from outside. */
    Use,

    /** The phone starts systems that nobody checked. */
    Boot,

    /** Another app made it, or this one signed by somebody else. */
    App,
}

/** What each of a phone's three keys is made for, and what is asked when it is made: "for one use" cannot be passed off as another. */
enum class ProvenKey(private val word: String, internal val purpose: Long, internal val seconds: Long?) {
    Strong("strong", SIGN, null), Open("open", AGREE, null), Release("release", SIGN, 5);

    /** "by": the id of the strong key that the two keys of the vault belong to. */
    fun question(by: String? = null): ByteArray = listOfNotNull("aitrack-vault-key-v1", word, by).joinToString("\n").encodeToByteArray()
}

private const val SIGN = 2L
private const val AGREE = 6L

/** How a certificate is signed by the next one. Others than these are not in such chains. */
enum class CertSign(internal val id: String) { RsaSha256("2a864886f70d01010b"), EcSha256("2a8648ce3d040302"), EcSha384("2a8648ce3d040303") }

/** Whether the key in "issuer" (a certificate, DER) signed this. "spki": that key as it stands in there. */
expect fun signedBy(issuer: ByteArray, spki: ByteArray, how: CertSign, data: ByteArray, signature: ByteArray): Boolean

/** "roots": SHA-256 of the public keys (hex). "signers": with which certificates the app has to be signed; null: this phone cannot tell. */
class KeyProofs(private val roots: Set<String> = GOOGLE, private val app: String = APP, private val signers: Set<String>? = null) {

    /** Null: the maker vouches for all three keys of this phone. */
    fun wrong(proof: VaultProof, strong: Jwk, open: Jwk, release: Jwk): ProofProblem? {
        val by = deviceId(strong)
        return wrong(proof.jwk, strong, ProvenKey.Strong, null) ?: wrong(proof.open, open, ProvenKey.Open, by) ?: wrong(proof.release, release, ProvenKey.Release, by)
    }

    internal fun wrong(chain: List<String>, key: Jwk, use: ProvenKey, by: String?): ProofProblem? {
        val certs = runCatching { chain.map { Cert(Base64Url.decode(it)) } }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return ProofProblem.Chain
        // The last one is a root, which signs itself: what counts of it is its key, which stands in this app.
        for ((n, c) in certs.withIndex()) {
            val next = certs.getOrNull(n + 1) ?: c
            if (!c.issuer.contentEquals(next.subject) || !c.signedBy(next)) return ProofProblem.Chain
        }
        if (hex(Sha256.digest(certs.last().spki)) !in roots) return ProofProblem.Root
        // Whoever has a key that is proven could sign a certificate with it that says anything: so only the first may say something. That the
        // others may sign certificates at all does not stand in them on real phones.
        if (certs.drop(1).any { it.says != null }) return ProofProblem.Chain
        val said = certs.first().says ?: return ProofProblem.Chain
        if (!certs.first().spki.contentEquals(P256 + x963Of(key))) return ProofProblem.Key
        return runCatching { read(said, use, by) }.getOrDefault(ProofProblem.Chain)
    }

    /** KeyDescription, as Android writes it. */
    private fun read(said: ByteArray, use: ProvenKey, by: String?): ProofProblem? {
        val d = one(said).items()
        if (d[1].number() !in HARDWARE || d[3].number() !in HARDWARE) return ProofProblem.Level
        if (!d[4].content.contentEquals(use.question(by))) return ProofProblem.Question
        val soft = d[6].named()
        val hard = d[7].named()
        val boot = hard[ROOT_OF_TRUST]?.items() ?: return ProofProblem.Boot
        // An owner's own system counts too, as long as the phone is locked to it.
        if (!boot[1].yes() || boot[2].number() !in 0L..1L) return ProofProblem.Boot
        val fits = hard[PURPOSE]?.items()?.map { it.number() } == listOf(use.purpose) && hard[ORIGIN]?.number() == 0L &&
            NO_AUTH !in hard && NO_AUTH !in soft && ON_BODY !in hard && ON_BODY !in soft && hard[AUTH_TYPE]?.number() == FINGER && hard[AUTH_SECONDS]?.number() == use.seconds
        if (!fits) return ProofProblem.Use
        val from = one((soft[APP_ID] ?: return ProofProblem.App).content).items()
        val names = from[0].items().map { it.items()[0].content.decodeToString() }
        if (names != listOf(app) || signers != null && from[1].items().map { hex(it.content) }.toSet() != signers) return ProofProblem.App
        return null
    }

    companion object {
        const val APP = "com.aitrackingsystem.app"

        /** The keys of the roots that Google publishes (docs/cloud/vault.md says where): RSA, and "Key Attestation CA1". */
        val GOOGLE = setOf("feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae", "3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec")

        private val HARDWARE = 1L..2L
        private const val FINGER = 2L
        private const val PURPOSE = 1
        private const val NO_AUTH = 503
        private const val AUTH_TYPE = 504
        private const val AUTH_SECONDS = 505
        private const val ON_BODY = 506
        private const val ORIGIN = 702
        private const val ROOT_OF_TRUST = 704
        private const val APP_ID = 709
    }
}

private fun hex(bytes: ByteArray) = bytes.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
private fun unhex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

/** How a P-256 key begins in a certificate; its 65 bytes follow. */
private val P256 = unhex("3059301306072a8648ce3d020106082a8648ce3d030107034200")

/** One value of a certificate (DER). Anything that is not written as it has to be throws. */
private class Der(private val all: ByteArray, private val from: Int, val kind: Int, val tag: Int, private val start: Int, private val end: Int) {
    val content: ByteArray get() = all.copyOfRange(start, end)
    val whole: ByteArray get() = all.copyOfRange(from, end)

    fun items(): List<Der> {
        require(kind and 0x20 != 0)
        return all(all, start, end)
    }

    /** Fields that each have a number, and what is in each; the one value of a field that stands for "yes" is nothing. */
    fun named(): Map<Int, Der> = items().also { l -> require(l.zipWithNext().all { (a, b) -> a.tag < b.tag }) }.associate { require(it.kind == 0xa0); it.tag to it.items().single() }

    fun number(): Long {
        require((tag == 2 || tag == 10) && kind == 0 && end - start in 1..8)
        return (start until end).fold(if (all[start] < 0) -1L else 0L) { n, i -> (n shl 8) or (all[i].toLong() and 0xff) }
    }

    fun yes(): Boolean = tag == 1 && kind == 0 && end - start == 1 && all[start] == 0xff.toByte()

    companion object {
        fun all(b: ByteArray, from: Int, to: Int): List<Der> {
            val out = mutableListOf<Der>()
            var at = from
            fun next(): Int { require(at < to); return b[at++].toInt() and 0xff }
            while (at < to) {
                val begin = at
                val first = next()
                var tag = first and 0x1f
                if (tag == 0x1f) {
                    tag = 0
                    do { val x = next(); require(tag < 1 shl 20); tag = (tag shl 7) or (x and 0x7f) } while (x and 0x80 != 0)
                }
                var size = next()
                if (size >= 0x80) {
                    val n = size and 0x7f
                    require(n in 1..3)
                    size = 0
                    repeat(n) { size = (size shl 8) or next() }
                    // Each length is written in one way only, the shortest.
                    require(size >= if (n == 1) 0x80 else 1 shl 8 * (n - 1))
                }
                require(size <= to - at)
                out += Der(b, begin, first and 0xe0, tag, at, at + size)
                at += size
            }
            return out
        }
    }
}

private fun one(b: ByteArray): Der = Der.all(b, 0, b.size).single()

/** What is needed of a certificate (X.509). */
private class Cert(private val der: ByteArray) {
    private val parts = one(der).also { require(it.tag == 16) }.items().also { require(it.size == 3) }
    private val fields = parts[0].items().let { f -> if (f[0].kind == 0xa0) f.drop(1) else f }
    val issuer: ByteArray = fields[2].whole
    val subject: ByteArray = fields[4].whole
    val spki: ByteArray = fields[5].whole
    private val more = fields.drop(6).find { it.kind == 0xa0 && it.tag == 3 }?.items()?.single()?.items().orEmpty().map { it.items() }
        .also { all -> require(all.map { hex(it[0].content) }.let { it.toSet().size == it.size }) }

    private fun extension(id: String): ByteArray? = more.find { hex(it[0].content) == id }?.last()?.content

    /** What Android says of the key; null: nothing. */
    val says: ByteArray? = extension("2b06010401d679020111")

    fun signedBy(next: Cert): Boolean {
        val how = CertSign.entries.find { it.id == hex(parts[1].items()[0].content) } ?: return false
        // What is signed names the way too: it has to be the same.
        if (!parts[1].whole.contentEquals(fields[1].whole)) return false
        val signature = parts[2].content.also { require(parts[2].tag == 3 && it[0] == 0.toByte()) }
        return signedBy(next.der, next.spki, how, parts[0].whole, signature.copyOfRange(1, signature.size))
    }
}
