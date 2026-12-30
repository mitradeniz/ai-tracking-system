package com.aitrackingsystem.shared

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile

/** The vault's closed copy in a folder of its own. What it cannot keep it says: a password that was not written is not to be believed kept. */
class FolderFiles(private val folder: File) : VaultFiles {
    private fun file(name: String) = File(folder, name)
    private fun ready() {
        if (!folder.isDirectory && !folder.mkdirs() && !folder.isDirectory) throw IOException("no folder")
    }

    override fun read(name: String): String? = file(name).takeIf { it.isFile }?.readText()

    /** Beside it, on the disk, then in its place: a crash leaves the old one or the new one. */
    override fun write(name: String, text: String) {
        ready()
        val part = file("$name$PART")
        FileOutputStream(part).use {
            it.write(text.encodeToByteArray())
            it.fd.sync()
        }
        if (!part.renameTo(file(name))) throw IOException("not moved")
    }

    /** What a crash left of a line gets an end first, so that the next one is whole. */
    override fun add(name: String, line: String) {
        ready()
        RandomAccessFile(file(name), "rw").use { f ->
            val size = f.length()
            val torn = size > 0 && f.run { seek(size - 1); read() } != '\n'.code
            f.seek(size)
            f.write(((if (torn) "\n" else "") + line + "\n").encodeToByteArray())
            f.fd.sync()
        }
    }

    override fun delete(name: String) {
        file(name).delete()
    }

    override fun names(): List<String> = folder.list().orEmpty().filter { !it.endsWith(PART) }

    override fun clear() {
        folder.listFiles()?.forEach { it.delete() }
    }

    private companion object {
        const val PART = ".part"
    }
}
