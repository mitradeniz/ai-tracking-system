package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import platform.Foundation.NSData
import platform.Foundation.NSFileManager
import platform.Foundation.NSTemporaryDirectory
import platform.Foundation.NSURL
import platform.Foundation.NSURLIsExcludedFromBackupKey
import platform.Foundation.dataWithContentsOfFile
import platform.Foundation.writeToFile
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What of the vault is written anew for Apple: the memory for the kit's key, and the files. */
@OptIn(ExperimentalForeignApi::class)
class VaultOnAppleTest {
    private fun hex(b: ByteArray) = b.joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }

    @Test
    fun argon2idIsTheSameHere() = runBlocking {
        // RFC 9106, 5.3.
        val tag = Argon2id.hash(ByteArray(32) { 1 }, ByteArray(16) { 2 }, 32, 3, 4, 32, Dispatchers.Default, ByteArray(8) { 3 }, ByteArray(12) { 4 })
        assertEquals("0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659", hex(tag))
    }

    @Test
    fun filesAreKeptWholeAndInNoBackup() {
        val folder = NSTemporaryDirectory() + "vault-test"
        NSFileManager.defaultManager.removeItemAtPath(folder, null)
        val f = ProtectedFiles("$folder/vault")
        assertNull(f.read("a"))
        assertTrue(f.names().isEmpty())
        f.write("a", "one")
        f.write("a", "ğüş")
        assertEquals("ğüş", f.read("a"))
        f.add("lines", "first")
        f.add("lines", "second")
        assertEquals("first\nsecond\n", f.read("lines"))
        // A crash left half a line.
        dataOf("first\nsec".encodeToByteArray()).writeToFile("$folder/vault/lines", true)
        f.add("lines", "third")
        assertEquals("first\nsec\nthird\n", f.read("lines"))
        assertEquals(listOf("a", "lines"), f.names().sorted())
        val values = NSURL.fileURLWithPath("$folder/vault", true).resourceValuesForKeys(listOf(NSURLIsExcludedFromBackupKey), null)!!
        assertEquals(true, values[NSURLIsExcludedFromBackupKey])
        f.delete("a")
        assertNull(f.read("a"))
        f.clear()
        assertTrue(f.names().isEmpty())
        assertNull(NSData.dataWithContentsOfFile("$folder/vault/lines"))
    }
}
