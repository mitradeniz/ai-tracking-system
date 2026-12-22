package com.aitrackingsystem.shared

import java.io.File

/** One file per value: for larger ones than SharedPreferences is made for (the last board, closed as it came). */
class FolderPrefs(private val folder: File) : Prefs {
    private fun file(key: String) = File(folder, Base64Url.encode(key.encodeToByteArray()))

    override fun get(key: String): String? = runCatching { file(key).readText() }.getOrNull()

    /** Written beside and moved into place, so that half a file is never read. What cannot be kept is not: it is a copy. */
    override fun set(key: String, value: String?) {
        runCatching {
            if (value == null) return@runCatching file(key).delete()
            folder.mkdirs()
            val part = File(folder, "${file(key).name}.part")
            part.writeText(value)
            part.renameTo(file(key))
        }
    }
}
