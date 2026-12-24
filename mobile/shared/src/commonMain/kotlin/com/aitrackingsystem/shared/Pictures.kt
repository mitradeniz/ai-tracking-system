package com.aitrackingsystem.shared

/** Images in one message, and what the manager's computer takes (packages/server/src/runners/supervisor.ts). */
const val MAX_IMAGES = 6

/** The longest side an image keeps: enough to read a screenshot's text. */
const val MAX_IMAGE_SIDE = 2000

private val PNG = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

/** What a PNG needs to look right. Not among them: eXIf, tEXt, zTXt, iTXt, tIME and whatever else says more than the picture. */
private val PNG_CHUNKS = setOf("IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs")

/**
 * The picture and nothing that was written about it: where and when it was taken, with what, small copies of it,
 * what follows its end. The pixels stay as they are, so it must already stand the right way up. Null when it is
 * not a whole JPEG or PNG: an image that cannot be cleaned is not sent.
 */
fun onlyThePicture(b: ByteArray): ByteArray? = runCatching {
    if (b.size > 8 && PNG.indices.all { b[it] == PNG[it] }) pngOnly(b) else if (b.size > 4 && b.u8(0) == 0xff && b.u8(1) == 0xd8) jpegOnly(b) else null
}.getOrNull()

private fun ByteArray.u8(i: Int) = this[i].toInt() and 0xff
private fun ByteArray.begins(at: Int, end: Int, word: String) = at + word.length <= end && word.indices.all { this[at + it].toInt() == word[it].code }

/** Copies ranges of the original one after the other. */
private class Kept(private val from: ByteArray) {
    private val to = ByteArray(from.size)
    private var size = 0
    fun add(start: Int, end: Int) {
        from.copyInto(to, size, start, end)
        size += end - start
    }
    fun done() = to.copyOf(size)
}

private fun jpegOnly(b: ByteArray): ByteArray? {
    val out = Kept(b)
    out.add(0, 2)
    var at = 2
    while (at + 1 < b.size) {
        if (b.u8(at) != 0xff) return null
        val marker = b.u8(at + 1)
        // Any number of FF may stand before a marker.
        if (marker == 0xff) { at += 1; continue }
        // The end: what a phone hangs on after it (a second picture, a film) stays here.
        if (marker == 0xd9) { out.add(at, at + 2); return out.done() }
        val body = at + 4
        val end = at + 2 + (b.u8(at + 2) shl 8) + b.u8(at + 3)
        if (end < body || end > b.size) return null
        val keep = when (marker) {
            0xe0 -> b.begins(body, end, "JFIF\u0000")
            0xe2 -> b.begins(body, end, "ICC_PROFILE\u0000")
            0xee -> b.begins(body, end, "Adobe")
            in 0xe1..0xef, 0xfe -> false
            else -> true
        }
        if (keep) out.add(at, end)
        at = end
        if (marker == 0xda) {
            // The picture's own data, up to the next marker that is not part of it.
            while (at + 1 < b.size && !(b.u8(at) == 0xff && b.u8(at + 1) != 0 && b.u8(at + 1) !in 0xd0..0xd7)) at += 1
            out.add(end, at)
        }
    }
    return null
}

private fun pngOnly(b: ByteArray): ByteArray? {
    val out = Kept(b)
    out.add(0, 8)
    var at = 8
    while (at + 12 <= b.size) {
        val length = (b.u8(at) shl 24) or (b.u8(at + 1) shl 16) or (b.u8(at + 2) shl 8) or b.u8(at + 3)
        if (length < 0 || length > b.size - at - 12) return null
        val end = at + 12 + length
        val name = b.decodeToString(at + 4, at + 8)
        if (name in PNG_CHUNKS) out.add(at, end)
        if (name == "IEND") return out.done()
        at = end
    }
    return null
}
