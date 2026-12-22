package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals

/** The same values as protocol/vectors/envelope.json (TypeScript and Go check that file). */
class ProtocolTest {
    @Test
    fun base64url() {
        val bytes = byteArrayOf(0, 1, 2, -6, -5, -4, -3, -2, -1)
        assertContentEquals(bytes, Base64Url.decode(Base64Url.encode(bytes)))
        assertEquals("-_8", Base64Url.encode(byteArrayOf(-5, -1)))
    }

    @Test
    fun sha256() {
        assertEquals("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0", Base64Url.encode(Sha256.digest("abc".encodeToByteArray())))
        assertEquals("47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU", Base64Url.encode(Sha256.digest(ByteArray(0))))
    }

    @Test
    fun deviceIdMatchesTheVectors() {
        val jwk = Jwk(x = "SFlrQwfqODTV5hFcMzIjE_juyTU6-pXOPw69R0MvjaA", y = "LUnh-Hp_aBWS4FbVDKwO5Y8DeaJSxkqV-6nlF-bMfpI")
        assertEquals("d_-sxyiIdb8qMCLU2KbNMK4A", deviceId(jwk))
        assertEquals("ZB67-5247-BFSA-60HD", deviceCode(jwk))
    }

    @Test
    fun derToRaw() {
        // r has a leading 0x00 (sign padding), s is short: both right-aligned in 32 bytes.
        val r = ByteArray(32) { (0x80 + it).toByte() }
        val s = ByteArray(31) { (it + 1).toByte() }
        val der = byteArrayOf(0x30, (2 + 33 + 2 + 31).toByte(), 0x02, 33, 0) + r + byteArrayOf(0x02, 31) + s
        val raw = EcdsaSignature.derToRaw(der)
        assertContentEquals(r, raw.copyOfRange(0, 32))
        assertContentEquals(byteArrayOf(0) + s, raw.copyOfRange(32, 64))
    }
}
