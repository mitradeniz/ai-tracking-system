package com.aitrackingsystem.shared

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Memory outside the program's heap. "free" gives it back. */
internal class BufferMemory(private val bytes: ByteBuffer, private val free: (ByteBuffer) -> Unit) : BigMemory {
    private val whole = bytes.order(ByteOrder.nativeOrder()).asLongBuffer()

    // By a view of its own each: the lanes work side by side, and a buffer has one place where it reads.
    override fun read(block: Int, into: LongArray) {
        whole.duplicate().run { position(block * WORDS); get(into, 0, WORDS) }
    }

    override fun write(block: Int, from: LongArray) {
        whole.duplicate().run { position(block * WORDS); put(from, 0, WORDS) }
    }

    override fun close() {
        val nothing = LongArray(WORDS)
        for (i in 0 until whole.capacity() / WORDS) write(i, nothing)
        free(bytes)
    }

    companion object {
        private const val WORDS = 128
        const val BLOCK = WORDS * 8
    }
}
