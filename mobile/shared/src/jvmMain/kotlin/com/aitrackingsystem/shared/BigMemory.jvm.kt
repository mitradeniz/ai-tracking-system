package com.aitrackingsystem.shared

import java.nio.ByteBuffer

actual fun bigMemory(blocks: Int): BigMemory = BufferMemory(ByteBuffer.allocateDirect(blocks * BufferMemory.BLOCK)) {}
