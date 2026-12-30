package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import platform.Foundation.NSApplicationSupportDirectory
import platform.Foundation.NSData
import platform.Foundation.NSDataWritingAtomic
import platform.Foundation.NSDataWritingFileProtectionComplete
import platform.Foundation.NSFileHandle
import platform.Foundation.NSFileManager
import platform.Foundation.NSNumber
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSURL
import platform.Foundation.NSURLIsExcludedFromBackupKey
import platform.Foundation.NSUserDomainMask
import platform.Foundation.dataWithContentsOfFile
import platform.Foundation.fileHandleForUpdatingAtPath
import platform.Foundation.numberWithBool
import platform.Foundation.writeToFile

/**
 * The vault's closed copy in a folder of its own: in no backup, and closed by the system while the phone is locked. Not in the caches,
 * which the system empties when it wants. What it cannot keep it says, like FolderFiles on Android.
 */
@OptIn(ExperimentalForeignApi::class)
class ProtectedFiles(private val folder: String) : VaultFiles {
    private val files get() = NSFileManager.defaultManager
    private fun file(name: String) = "$folder/$name"
    private fun ready() {
        if (!files.createDirectoryAtPath(folder, true, null, null)) throw NotKept()
        if (!NSURL.fileURLWithPath(folder, true).setResourceValue(NSNumber.numberWithBool(true), NSURLIsExcludedFromBackupKey, null)) throw NotKept()
    }

    override fun read(name: String): String? = NSData.dataWithContentsOfFile(file(name))?.let { bytesOf(it).decodeToString() }

    override fun write(name: String, text: String) {
        ready()
        if (!dataOf(text.encodeToByteArray()).writeToFile(file(name), NSDataWritingAtomic or NSDataWritingFileProtectionComplete, null)) throw NotKept()
    }

    /** What a crash left of a line gets an end first, so that the next one is whole. */
    override fun add(name: String, line: String) {
        if (!files.fileExistsAtPath(file(name))) return write(name, line + "\n")
        val f = NSFileHandle.fileHandleForUpdatingAtPath(file(name)) ?: throw NotKept()
        try {
            val size = files.contentsAtPath(file(name))?.length ?: throw NotKept()
            val torn = size > 0uL && f.seekToOffset(size - 1uL, null) && f.readDataUpToLength(1uL, null)?.let { bytesOf(it).singleOrNull() } != '\n'.code.toByte()
            if (!f.seekToEndReturningOffset(null, null) || !f.writeData(dataOf(((if (torn) "\n" else "") + line + "\n").encodeToByteArray()), null) || !f.synchronizeAndReturnError(null)) throw NotKept()
        } finally {
            f.closeAndReturnError(null)
        }
    }

    override fun delete(name: String) {
        files.removeItemAtPath(file(name), null)
    }

    override fun names(): List<String> = files.contentsOfDirectoryAtPath(folder, null).orEmpty().mapNotNull { it as? String }
    override fun clear() {
        files.removeItemAtPath(folder, null)
    }

    private class NotKept : Exception("not kept")
}

fun vaultFolder(): String = "${NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, true).first()}/vault"
