package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import platform.Foundation.NSCachesDirectory
import platform.Foundation.NSData
import platform.Foundation.NSDataWritingAtomic
import platform.Foundation.NSDataWritingFileProtectionComplete
import platform.Foundation.NSFileManager
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSUserDomainMask
import platform.Foundation.dataWithContentsOfFile
import platform.Foundation.writeToFile

/**
 * A file for each value, for copies of what the hub has: what was read last, to be there without a connection. In no backup, and
 * closed while the phone is locked. What cannot be written then is not: it is a copy.
 */
@OptIn(ExperimentalForeignApi::class)
class FilePrefs(name: String) : Prefs {
    private val folder = "${NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, true).first()}/$name"
    private fun file(key: String) = "$folder/${Base64Url.encode(key.encodeToByteArray())}"

    override fun get(key: String): String? = NSData.dataWithContentsOfFile(file(key))?.let { bytesOf(it).decodeToString() }

    override fun set(key: String, value: String?) {
        val files = NSFileManager.defaultManager
        if (value == null) {
            files.removeItemAtPath(file(key), null)
            return
        }
        files.createDirectoryAtPath(folder, true, null, null)
        // One that cannot be replaced goes: an old copy is not to look like the newest.
        if (!dataOf(value.encodeToByteArray()).writeToFile(file(key), NSDataWritingAtomic or NSDataWritingFileProtectionComplete, null)) files.removeItemAtPath(file(key), null)
    }

    fun clear() {
        NSFileManager.defaultManager.removeItemAtPath(folder, null)
    }
}
