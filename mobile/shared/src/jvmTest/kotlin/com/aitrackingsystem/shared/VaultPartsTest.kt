package com.aitrackingsystem.shared

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import java.security.SecureRandom
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What the vault is made of besides the format: the kit's key from words, one-time codes, made passwords. */
class VaultPartsTest {
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
    private fun argon(password: ByteArray, salt: ByteArray, memory: Int, passes: Int, lanes: Int, secret: ByteArray = ByteArray(0), more: ByteArray = ByteArray(0)) =
        runBlocking { hex(Argon2id.hash(password, salt, memory, passes, lanes, 32, Dispatchers.Default, secret, more)) }

    private val random = { n: Int -> ByteArray(n).also { SecureRandom().nextBytes(it) } }

    @Test
    fun argon2idIsTheOneOfTheRfc() {
        // RFC 9106, 5.3.
        assertEquals("0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659", argon(ByteArray(32) { 1 }, ByteArray(16) { 2 }, 32, 3, 4, ByteArray(8) { 3 }, ByteArray(12) { 4 }))
        // Made by OpenSSL (Node's crypto.argon2Sync), with the numbers of a kit too.
        val words = "abacus abdomen zoom".encodeToByteArray()
        val salt = ByteArray(16) { 2 }
        assertEquals("791b14e1938b0b0819159ec2cc40f1c677d18dac5859f927207610465b74a36d", argon(words, salt, 64, 3, 4))
        assertEquals("af737cbf4b720cb5d3b42a8024e4e73951fc4f56791318ce37d11f31a1773330", argon(words, salt, 1000, 2, 1))
        assertEquals("6f1115af81660549f3f2f13ad26c5a1a3741bb7de5cbb8d1ec44d0da27c6be88", argon(words, salt, 64 * 1024, 3, 4))
        assertEquals("aaf77a90bc97e74d1517b1f945b55be367da1bc9e472249e29e146605857d3c8", argon(words, salt, 256 * 1024, 3, 4))
    }

    @Test
    fun codesAreThoseOfTheRfc() {
        assertEquals("a9993e364706816aba3e25717850c26c9cd0d89d", hex(Sha1.digest("abc".encodeToByteArray())))
        assertEquals("da39a3ee5e6b4b0d3255bfef95601890afd80709", hex(Sha1.digest(ByteArray(0))))
        // RFC 6238, appendix B: the secret is "12345678901234567890".
        val t = Totp.read("GEZDGNBVGY3TQOJQ GEZDGNBVGY3TQOJQ")!!.copy(digits = 8)
        for ((at, code) in mapOf(59L to "94287082", 1111111109L to "07081804", 1111111111L to "14050471", 1234567890L to "89005924", 2000000000L to "69279037", 20000000000L to "65353130")) assertEquals(code, t.code(at * 1000))
        assertEquals(1_000, t.left(59_000))
    }

    @Test
    fun aCodesSecretIsReadAsSitesShowIt() {
        assertEquals(Totp("MADEUPTOTPSECRET"), Totp.read(" made-uptotp secret== "))
        assertEquals(Totp("MADEUPTOTPSECRET", 8, 60), Totp.read("otpauth://totp/Example:me?secret=MADEUPTOTPSECRET&issuer=Example&digits=8&period=60&algorithm=SHA1"))
        for (bad in listOf("", "1234", "MADEUP!", "ABC", "otpauth://hotp/x?secret=MADEUPTOTPSECRET", "otpauth://totp/x?secret=MADEUPTOTPSECRET&algorithm=SHA256", "otpauth://totp/x?secret=MADEUPTOTPSECRET&digits=x", "otpauth://totp/x?secret=MADEUPTOTPSECRET&period=0")) assertNull(Totp.read(bad), bad)
    }

    @Test
    fun madePasswordsHaveWhatWasAskedFor() {
        val all = List(500) { makePassword(PasswordRule(), random) }
        assertEquals(500, all.toSet().size)
        for (p in all) assertTrue(p.length == 20 && p.any { it.isDigit() } && p.any { it.isUpperCase() } && p.any { it.isLowerCase() } && p.any { !it.isLetterOrDigit() } && p.none { it in "0O1lI" }, p)
        assertTrue(makePassword(PasswordRule(12, digits = false, signs = false), random).all { it.isLetter() })
        assertEquals(12 to 64, makePassword(PasswordRule(1), random).length to makePassword(PasswordRule(999), random).length)
    }

    @Test
    fun theKitsWordsAreTheWholeList() {
        assertEquals(7776, KitWords.all.toSet().size)
        assertEquals("abacus" to "zoom", KitWords.all.first() to KitWords.all.last())
        val six = KitWords.pick(random)
        assertEquals(6, six.size)
        assertNotEquals(six, KitWords.pick(random))
        // As it is typed on a Turkish keyboard, and from a list written one under the other.
        assertEquals(listOf("abiding", "yo-yo"), KitWords.read(" 1. Abıding,\n2. YO-YO "))
        assertEquals(listOf("kelime"), KitWords.unknown(listOf("abacus", "kelime")))
    }

    @Test
    fun aNearlyFullVaultIsSaid() {
        assertNull(fullOf(799, 1000, 3, 10, 1000))
        assertEquals(VaultFull(80, room = true), fullOf(800, 1000, 3, 10, 1000))
        assertEquals(VaultFull(90, room = true), fullOf(10, (32L shl 20) * 9 / 10 + 1, 3, 10, 1000))
        assertEquals(VaultFull(85, room = false), fullOf(810, 1000, 3, 17_000, 1000))
        assertEquals(VaultFull(100, room = false), fullOf(1, 1000, 700, 10, 1000))
    }

    @Test
    fun belowIsEvenlySpread() {
        // A byte pair past the last whole round is thrown away, not folded back.
        val given = ArrayDeque(listOf(0xff, 0xff, 0, 5))
        assertEquals(5, randomBelow(7776) { n -> ByteArray(n) { given.removeFirst().toByte() } })
    }

    @Test
    fun theClosedCopyIsKeptOrSaysSo() {
        val dir = java.nio.file.Files.createTempDirectory("vault").toFile()
        try {
            val f = FolderFiles(java.io.File(dir, "a/b"))
            assertNull(f.read("x"))
            f.write("x", "one")
            f.write("x", "two")
            f.add("lines", "1")
            java.io.File(dir, "a/b/lines").appendText("half of a li")
            f.add("lines", "2")
            assertEquals("two" to listOf("1", "half of a li", "2", ""), f.read("x") to f.read("lines")!!.split('\n'))
            assertEquals(listOf("lines", "x"), f.names().sorted())
            f.clear()
            assertEquals(emptyList(), f.names())
            java.io.File(dir, "file").writeText("")
            val blocked = FolderFiles(java.io.File(dir, "file"))
            assertTrue(runCatching { blocked.write("x", "y") }.isFailure && runCatching { blocked.add("x", "y") }.isFailure)
        } finally {
            dir.deleteRecursively()
        }
    }
}
