package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/**
 * The JSON of a signed payload, taken only when it can be read in one way: packages/core/src/payload.ts says
 * why, and hub/envelope/payload.go does the same. kotlinx.serialization by itself takes a word without quotes,
 * a name that stands there twice and 1e3. The whole grammar is checked here, so that it cannot take more
 * than the others.
 */
internal object Payload {
    private const val MAX_DEPTH = 32
    private const val MAX_WHOLE = 9_007_199_254_740_991L

    /** The object in a payload (base64url of UTF-8 JSON); null when it is none, or could be read in another way too. */
    fun read(encoded: String): JsonObject? = try {
        val text = Base64Url.decode(encoded).decodeToString(throwOnInvalidSequence = true)
        if (Reading(text).one()) Json.parseToJsonElement(text) as? JsonObject else null
    } catch (e: Exception) {
        null
    }

    private class No : IllegalArgumentException("not JSON that is read in one way")

    private class Reading(private val text: String) {
        private var i = 0

        fun one(): Boolean = try {
            space()
            value(0)
            space()
            i == text.length
        } catch (e: No) {
            false
        }

        private fun need(ok: Boolean) { if (!ok) throw No() }
        private fun peek(): Char = if (i < text.length) text[i] else throw No()
        private fun take(c: Char) { need(peek() == c); i++ }
        private fun space() { while (i < text.length && text[i] in " \t\r\n") i++ }

        private fun value(depth: Int) {
            when (peek()) {
                '{' -> {
                    val names = mutableSetOf<String>()
                    list('{', '}', depth) {
                        val name = string()
                        need(name.length in 1..32 && name.all { it in 'a'..'z' } && names.add(name))
                        space()
                        take(':')
                        space()
                        value(depth + 1)
                    }
                }
                '[' -> list('[', ']', depth) { value(depth + 1) }
                '"' -> string()
                't' -> word("true")
                'f' -> word("false")
                'n' -> word("null")
                else -> whole()
            }
        }

        private fun list(open: Char, close: Char, depth: Int, each: () -> Unit) {
            need(depth < MAX_DEPTH)
            take(open)
            space()
            if (peek() == close) { i++; return }
            while (true) {
                each()
                space()
                if (peek() == close) { i++; return }
                take(',')
                space()
            }
        }

        private fun word(w: String) { need(text.startsWith(w, i)); i += w.length }

        /** A whole number from 0, written as its digits; what comes after them is looked at by the caller. */
        private fun whole() {
            val from = i
            while (i < text.length && text[i] in '0'..'9') i++
            val digits = text.substring(from, i)
            need(digits.length in 1..16 && (digits == "0" || digits[0] != '0') && digits.toLong() <= MAX_WHOLE)
        }

        private fun string(): String {
            val out = StringBuilder()
            take('"')
            while (true) {
                val c = peek()
                i++
                when {
                    c == '"' -> break
                    c < ' ' -> throw No()
                    c == '\\' -> out.append(escaped())
                    else -> out.append(c)
                }
            }
            // Half of a character that takes two.
            for ((n, c) in out.withIndex()) need(if (c.isHighSurrogate()) out.getOrNull(n + 1)?.isLowSurrogate() == true else !c.isLowSurrogate() || (n > 0 && out[n - 1].isHighSurrogate()))
            return out.toString()
        }

        private fun escaped(): Char {
            val c = peek()
            i++
            return when (c) {
                '"', '\\', '/' -> c
                'b' -> '\b'
                'f' -> '\u000C'
                'n' -> '\n'
                'r' -> '\r'
                't' -> '\t'
                'u' -> {
                    need(i + 4 <= text.length)
                    val hex = text.substring(i, i + 4)
                    need(hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' })
                    i += 4
                    hex.toInt(16).toChar()
                }
                else -> throw No()
            }
        }
    }
}

/** Whether a point lies on P-256: numbers of 256 bits in eight parts of 32, the lowest first. */
internal object Curve {
    private val P = parts("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff")
    private val B = parts("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b")

    private fun parts(hex: String) = LongArray(8) { hex.substring(56 - it * 8, 64 - it * 8).toLong(16) }
    private fun parts(bytes: ByteArray) = LongArray(8) { p -> (0 until 4).fold(0L) { n, b -> n shl 8 or (bytes[28 - p * 4 + b].toLong() and 0xff) } }

    /** y² = x³ − 3x + b, for two numbers smaller than p (32 bytes each, the highest first). */
    fun has(x: ByteArray, y: ByteArray): Boolean {
        if (x.size != 32 || y.size != 32) return false
        val (a, b) = parts(x) to parts(y)
        if (!less(a, P) || !less(b, P)) return false
        val left = add(times(b, b), add(a, add(a, a)))
        return left.contentEquals(add(times(times(a, a), a), B))
    }

    private fun less(a: LongArray, b: LongArray): Boolean {
        for (i in 7 downTo 0) if (a[i] != b[i]) return a[i] < b[i]
        return false
    }

    private fun add(a: LongArray, b: LongArray): LongArray {
        val sum = LongArray(8)
        var carry = 0L
        for (i in 0 until 8) {
            val n = a[i] + b[i] + carry
            sum[i] = n and 0xffffffffL
            carry = n shr 32
        }
        if (carry == 0L && less(sum, P)) return sum
        var borrow = 0L
        for (i in 0 until 8) {
            val n = sum[i] - P[i] - borrow
            sum[i] = n and 0xffffffffL
            borrow = if (n < 0) 1 else 0
        }
        return sum
    }

    private fun times(a: LongArray, b: LongArray): LongArray {
        var out = LongArray(8)
        for (bit in 255 downTo 0) {
            out = add(out, out)
            if (a[bit / 32] shr (bit % 32) and 1L == 1L) out = add(out, b)
        }
        return out
    }
}
