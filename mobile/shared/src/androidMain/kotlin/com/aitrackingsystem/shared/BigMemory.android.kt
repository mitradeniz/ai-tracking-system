package com.aitrackingsystem.shared

import android.os.SharedMemory

/** An app's heap has no more than 256 MB in all on many phones. Shared with nobody: it has no name outside. */
actual fun bigMemory(blocks: Int): BigMemory {
    val memory = SharedMemory.create(null, blocks * BufferMemory.BLOCK)
    return BufferMemory(memory.mapReadWrite()) {
        SharedMemory.unmap(it)
        memory.close()
    }
}
