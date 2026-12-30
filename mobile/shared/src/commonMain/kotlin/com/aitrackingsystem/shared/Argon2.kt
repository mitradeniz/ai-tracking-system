package com.aitrackingsystem.shared

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** The memory Argon2 fills: blocks of 128 numbers. 256 MB of it are more than an Android app may have on its heap. */
interface BigMemory {
    fun read(block: Int, into: LongArray)
    fun write(block: Int, from: LongArray)

    /** Overwrites it and gives it back. */
    fun close()
}

/** Memory for this many blocks (1 KB each). Throws when the phone does not have it. */
expect fun bigMemory(blocks: Int): BigMemory

/** BLAKE2b (RFC 7693) without a key; Argon2 is made of it. */
internal object Blake2b {
    private val IV = longArrayOf(
        0x6a09e667f3bcc908, -0x4498517a7b3558c5, 0x3c6ef372fe94f82b, -0x5ab00ac5a0e2c90f,
        0x510e527fade682d1, -0x64fa9773d4c193e1, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
    )
    private val SIGMA = arrayOf(
        intArrayOf(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15), intArrayOf(14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3),
        intArrayOf(11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4), intArrayOf(7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8),
        intArrayOf(9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13), intArrayOf(2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9),
        intArrayOf(12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11), intArrayOf(13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10),
        intArrayOf(6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5), intArrayOf(10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0),
    )

    fun digest(data: ByteArray, size: Int): ByteArray {
        require(size in 1..64)
        val h = IV.copyOf()
        h[0] = h[0] xor 0x01010000L xor size.toLong()
        val m = LongArray(16)
        val v = LongArray(16)
        var at = 0
        while (true) {
            val last = data.size - at <= 128
            val n = minOf(128, data.size - at)
            for (i in 0 until 16) m[i] = word(data, at + i * 8, at + n)
            at += n
            h.copyInto(v)
            IV.copyInto(v, 8)
            v[12] = v[12] xor at.toLong()
            if (last) v[14] = v[14].inv()
            for (round in 0 until 12) {
                val s = SIGMA[round % 10]
                mix(v, 0, 4, 8, 12, m[s[0]], m[s[1]])
                mix(v, 1, 5, 9, 13, m[s[2]], m[s[3]])
                mix(v, 2, 6, 10, 14, m[s[4]], m[s[5]])
                mix(v, 3, 7, 11, 15, m[s[6]], m[s[7]])
                mix(v, 0, 5, 10, 15, m[s[8]], m[s[9]])
                mix(v, 1, 6, 11, 12, m[s[10]], m[s[11]])
                mix(v, 2, 7, 8, 13, m[s[12]], m[s[13]])
                mix(v, 3, 4, 9, 14, m[s[14]], m[s[15]])
            }
            for (i in 0 until 8) h[i] = h[i] xor v[i] xor v[i + 8]
            if (last) break
        }
        return ByteArray(size) { (h[it / 8] ushr (8 * (it % 8))).toByte() }
    }

    private fun mix(v: LongArray, a: Int, b: Int, c: Int, d: Int, x: Long, y: Long) {
        v[a] = v[a] + v[b] + x
        v[d] = (v[d] xor v[a]).rotateRight(32)
        v[c] = v[c] + v[d]
        v[b] = (v[b] xor v[c]).rotateRight(24)
        v[a] = v[a] + v[b] + y
        v[d] = (v[d] xor v[a]).rotateRight(16)
        v[c] = v[c] + v[d]
        v[b] = (v[b] xor v[c]).rotateRight(63)
    }

    /** Eight bytes, the smallest first; those from "end" on are 0. */
    internal fun word(b: ByteArray, from: Int, end: Int = b.size): Long {
        var w = 0L
        for (i in 7 downTo 0) w = w shl 8 or (if (from + i < end) b[from + i].toLong() and 0xff else 0)
        return w
    }
}

/**
 * Argon2id (RFC 9106, version 0x13): makes a key of words, so that trying many of them takes a lot of time and memory. Held to
 * the RFC's own example and to those of another program (Argon2Test).
 */
object Argon2id {
    private const val WORDS = 128
    private const val SLICES = 4

    /** "memory": in KB. "on": where the lanes are worked on, side by side; the result does not depend on it. */
    suspend fun hash(password: ByteArray, salt: ByteArray, memory: Int, passes: Int, lanes: Int, size: Int, on: CoroutineDispatcher, secret: ByteArray = ByteArray(0), more: ByteArray = ByteArray(0), room: (Int) -> BigMemory = ::bigMemory): ByteArray {
        require(lanes in 1..16 && passes >= 1 && memory >= 8 * lanes && salt.size >= 8 && size >= 4)
        val segment = memory / (SLICES * lanes)
        val length = segment * SLICES
        val blocks = length * lanes
        val start = Blake2b.digest(
            le(lanes) + le(size) + le(memory) + le(passes) + le(0x13) + le(2) + le(password.size) + password + le(salt.size) + salt + le(secret.size) + secret + le(more.size) + more, 64,
        )
        val m = room(blocks)
        try {
            for (lane in 0 until lanes) for (i in 0..1) m.write(lane * length + i, words(long(start + le(i) + le(lane), 1024)))
            for (pass in 0 until passes) for (slice in 0 until SLICES) coroutineScope {
                // Within a slice a lane reads of the others only what is finished.
                for (lane in 0 until lanes) launch(on) { Segment(m, lanes, segment, passes, blocks).fill(pass, lane, slice) }
            }
            val last = LongArray(WORDS)
            val one = LongArray(WORDS)
            for (lane in 0 until lanes) {
                m.read(lane * length + length - 1, one)
                for (i in last.indices) last[i] = last[i] xor one[i]
            }
            return long(ByteArray(1024) { (last[it / 8] ushr (8 * (it % 8))).toByte() }, size)
        } finally {
            m.close()
        }
    }

    private fun le(n: Int) = ByteArray(4) { (n ushr (8 * it)).toByte() }
    private fun words(b: ByteArray) = LongArray(WORDS) { Blake2b.word(b, it * 8) }

    /** A hash of any length (H' in the RFC). */
    private fun long(data: ByteArray, size: Int): ByteArray {
        val from = le(size) + data
        if (size <= 64) return Blake2b.digest(from, size)
        val out = ByteArray(size)
        var v = Blake2b.digest(from, 64)
        var at = 0
        while (size - at > 64) {
            v.copyInto(out, at, 0, 32)
            at += 32
            v = Blake2b.digest(v, minOf(64, size - at))
        }
        v.copyInto(out, at)
        return out
    }

    private class Segment(private val m: BigMemory, private val lanes: Int, private val segment: Int, private val passes: Int, private val blocks: Int) {
        private val length = segment * SLICES
        private val before = LongArray(WORDS)
        private val other = LongArray(WORDS)
        private val mixed = LongArray(WORDS)

        fun fill(pass: Int, lane: Int, slice: Int) {
            // In the first half of the first pass the places do not depend on what is hashed.
            val blind = pass == 0 && slice < 2
            val input = LongArray(WORDS)
            val places = LongArray(WORDS)
            val zero = LongArray(WORDS)
            if (blind) longArrayOf(pass.toLong(), lane.toLong(), slice.toLong(), blocks.toLong(), passes.toLong(), 2).copyInto(input)
            fun next() {
                input[6]++
                places.fill(0)
                compress(zero, input, places)
                val once = places.copyOf()
                places.fill(0)
                compress(zero, once, places)
            }
            val first = if (pass == 0 && slice == 0) 2 else 0
            if (blind && first != 0) next()
            val out = LongArray(WORDS)
            m.read(lane * length + (slice * segment + first + length - 1) % length, before)
            for (i in first until segment) {
                if (blind && i % WORDS == 0) next()
                val pseudo = if (blind) places[i % WORDS] else before[0]
                val from = if (pass == 0 && slice == 0) lane else ((pseudo ushr 32) % lanes).toInt()
                val same = from == lane
                val area = (if (pass == 0) slice * segment else length - segment) + (if (same) i - 1 else if (i == 0) -1 else 0)
                val x = (pseudo and 0xffffffffL).let { (it * it) ushr 32 }
                val back = area - 1 - ((area * x) ushr 32)
                val begin = if (pass == 0) 0 else (slice + 1) % SLICES * segment
                m.read(from * length + ((begin + back) % length).toInt(), other)
                val at = lane * length + slice * segment + i
                if (pass == 0) out.fill(0) else m.read(at, out)
                compress(before, other, out)
                m.write(at, out)
                out.copyInto(before)
            }
        }

        /** G in the RFC; "out" is what stood there, and is mixed in. */
        private fun compress(a: LongArray, b: LongArray, out: LongArray) {
            val z = mixed
            for (i in z.indices) {
                val r = a[i] xor b[i]
                z[i] = r
                out[i] = out[i] xor r
            }
            for (i in 0 until 128 step 16) permute(z, i, 1, 2)
            for (i in 0 until 16 step 2) permute(z, i, 1, 16)
            for (i in z.indices) out[i] = out[i] xor z[i]
        }

        /** P in the RFC, over eight pairs: "one" from the first of a pair to its second, "pair" to the next pair. */
        private fun permute(z: LongArray, at: Int, one: Int, pair: Int) {
            for (half in 0..1) for (k in 0..3) {
                // The columns, then the diagonals.
                val shift = if (half == 0) 0 else 1
                val ia = at + k / 2 * pair + k % 2 * one
                val ib = (k + shift) % 4 + 4
                val ic = (k + 2 * shift) % 4 + 8
                val id = (k + 3 * shift) % 4 + 12
                val pb = at + ib / 2 * pair + ib % 2 * one
                val pc = at + ic / 2 * pair + ic % 2 * one
                val pd = at + id / 2 * pair + id % 2 * one
                var va = z[ia]
                var vb = z[pb]
                var vc = z[pc]
                var vd = z[pd]
                va = blend(va, vb)
                vd = (vd xor va).rotateRight(32)
                vc = blend(vc, vd)
                vb = (vb xor vc).rotateRight(24)
                va = blend(va, vb)
                vd = (vd xor va).rotateRight(16)
                vc = blend(vc, vd)
                vb = (vb xor vc).rotateRight(63)
                z[ia] = va
                z[pb] = vb
                z[pc] = vc
                z[pd] = vd
            }
        }

        private fun blend(x: Long, y: Long): Long = x + y + 2 * (x and 0xffffffffL) * (y and 0xffffffffL)
    }
}
