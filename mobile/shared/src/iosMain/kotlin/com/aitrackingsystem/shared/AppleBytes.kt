package com.aitrackingsystem.shared

import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.addressOf
import kotlinx.cinterop.usePinned
import platform.Foundation.NSData
import platform.Foundation.create
import platform.posix.memcpy

/** Kotlin's bytes and Apple's, for Swift and Kotlin both. */
@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
fun dataOf(bytes: ByteArray): NSData = if (bytes.isEmpty()) NSData() else bytes.usePinned { NSData.create(bytes = it.addressOf(0), length = bytes.size.toULong()) }

@OptIn(ExperimentalForeignApi::class)
fun bytesOf(data: NSData): ByteArray = ByteArray(data.length.toInt()).also { out -> if (out.isNotEmpty()) out.usePinned { memcpy(it.addressOf(0), data.bytes, data.length) } }
