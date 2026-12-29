package com.aitrackingsystem.shared

/** SHA-1 (FIPS 180-4): only for the one-time codes of websites, which are made with it. */
internal object Sha1 {
    fun digest(message: ByteArray): ByteArray {
        val h = intArrayOf(0x67452301, -0x10325477, -0x67452302, 0x10325476, -0x3c2d1e10)
        val padded = ByteArray((message.size + 9 + 63) / 64 * 64)
        message.copyInto(padded)
        padded[message.size] = 0x80.toByte()
        for (i in 0 until 8) padded[padded.size - 1 - i] = (message.size * 8L ushr (8 * i)).toByte()
        val w = IntArray(80)
        for (chunk in padded.indices step 64) {
            for (t in 0 until 16) w[t] = (0..3).fold(0) { n, i -> n shl 8 or (padded[chunk + t * 4 + i].toInt() and 0xff) }
            for (t in 16 until 80) w[t] = (w[t - 3] xor w[t - 8] xor w[t - 14] xor w[t - 16]).rotateLeft(1)
            var (a, b, c, d, e) = h
            for (t in 0 until 80) {
                val (f, k) = when (t / 20) {
                    0 -> (b and c or (b.inv() and d)) to 0x5a827999
                    1 -> (b xor c xor d) to 0x6ed9eba1
                    2 -> (b and c or (b and d) or (c and d)) to -0x70e44324
                    else -> (b xor c xor d) to -0x359d3e2a
                }
                val n = a.rotateLeft(5) + f + e + k + w[t]
                e = d
                d = c
                c = b.rotateLeft(30)
                b = a
                a = n
            }
            h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e
        }
        return ByteArray(20) { (h[it / 4] ushr (24 - it % 4 * 8)).toByte() }
    }

    fun hmac(key: ByteArray, data: ByteArray): ByteArray {
        val k = (if (key.size > 64) digest(key) else key).copyOf(64)
        fun pad(x: Int) = ByteArray(64) { (k[it].toInt() xor x).toByte() }
        return digest(pad(0x5c) + digest(pad(0x36) + data))
    }
}

/** A one-time-code secret (RFC 6238) with SHA-1, as nearly all sites use it. "secret": base32, as the site shows it. */
data class Totp(val secret: String, val digits: Int = 6, val period: Int = 30) {
    fun code(now: Long): String {
        val step = now / 1000 / period
        val mac = Sha1.hmac(bytesOf(secret)!!, ByteArray(8) { (step ushr (56 - it * 8)).toByte() })
        val at = mac.last().toInt() and 15
        val n = (0..3).fold(0) { n, i -> n shl 8 or (mac[at + i].toInt() and 0xff) } and 0x7fffffff
        var most = 1
        repeat(digits) { most *= 10 }
        return (n % most).toString().padStart(digits, '0')
    }

    /** How long the code of now still counts (ms). */
    fun left(now: Long): Long = period * 1000L - now % (period * 1000L)

    companion object {
        /** What a site shows ("JBSW Y3DP …"), or the address in its QR code ("otpauth://totp/…"); null when it is neither, or of a sort that this app does not make. */
        fun read(typed: String): Totp? {
            val text = typed.trim()
            if (!text.startsWith("otpauth:", ignoreCase = true)) return of(text, 6, 30)
            if (!text.startsWith("otpauth://totp/", ignoreCase = true)) return null
            val said = text.substringAfter('?', "").substringBefore('#').split('&').associate { it.substringBefore('=').lowercase() to it.substringAfter('=', "") }
            if (said["algorithm"]?.uppercase()?.let { it != "SHA1" } == true) return null
            fun number(name: String, usual: Int) = if (name in said) said.getValue(name).toIntOrNull() ?: -1 else usual
            return of(said["secret"].orEmpty().replace("%3D", "=", ignoreCase = true), number("digits", 6), number("period", 30))
        }

        internal fun of(secret: String, digits: Int, period: Int): Totp? {
            val plain = secret.uppercase().filter { !it.isWhitespace() && it != '-' }.trimEnd('=')
            return Totp(plain, digits, period).takeIf { digits in 6..8 && period in 10..300 && (bytesOf(plain)?.size ?: 0) >= 5 }
        }

        /** Base32 (RFC 4648) without its padding. */
        private fun bytesOf(text: String): ByteArray? {
            val out = ArrayList<Byte>()
            var bits = 0
            var count = 0
            for (c in text) {
                val v = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c)
                if (v < 0) return null
                bits = (bits shl 5 or v) and 0xffff
                count += 5
                if (count >= 8) {
                    count -= 8
                    out += (bits shr count).toByte()
                }
            }
            return out.toByteArray()
        }
    }
}
