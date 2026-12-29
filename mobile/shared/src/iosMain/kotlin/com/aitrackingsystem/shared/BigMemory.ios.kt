package com.aitrackingsystem.shared

/** An iPhone's app may have that much on its heap. */
actual fun bigMemory(blocks: Int): BigMemory = HeapMemory(blocks)

/** On the heap, in pieces. */
private class HeapMemory(blocks: Int) : BigMemory {
    private val pieces = Array((blocks + PIECE - 1) / PIECE) { LongArray(minOf(PIECE, blocks - it * PIECE) * WORDS) }
    override fun read(block: Int, into: LongArray) {
        pieces[block / PIECE].copyInto(into, 0, block % PIECE * WORDS, block % PIECE * WORDS + WORDS)
    }
    override fun write(block: Int, from: LongArray) {
        from.copyInto(pieces[block / PIECE], block % PIECE * WORDS, 0, WORDS)
    }
    override fun close() = pieces.forEach { it.fill(0) }

    private companion object {
        const val PIECE = 1024
        const val WORDS = 128
    }
}
