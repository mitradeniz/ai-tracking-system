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

    @Test
    fun showsEachMessageOnceAndWhatWaitsLast() {
        fun m(id: String) = PersonMessage(id, "text of $id")
        val doc = ManagerDoc(
            queued = listOf(m("m3"), m("m4")),
            log = listOf(
                ManagerRunDoc("r4", "failed", "", "text of m4", listOf(m("m4"))),
                ManagerRunDoc("r3", "done", "", "both", listOf(m("m1"), m("m2")), reply = "Yes."),
                ManagerRunDoc("r2", "failed", "", "text of m1", listOf(m("m1"))),
                ManagerRunDoc("r1", "done", "", "from before"),
                ManagerRunDoc("r0", "done", ""),
            ),
        )
        val talks = talksOf(doc)
        assertEquals(listOf("r1", "r3", "m3", "m4"), talks.map { it.key })
        assertEquals("from before", talks[0].messages.single().text)
        assertEquals(listOf(null, "r4"), talks.drop(2).map { it.last?.id })
        assertEquals(listOf(false, false, true, true), talks.map { it.canEdit(null) })
        val reading = Talk("r", listOf(m("m")), ManagerRunDoc("r", "running", ""))
        assertEquals(listOf(true, false), listOf(reading.canEdit(ManagerLiveDoc()), reading.canEdit(ManagerLiveDoc(acting = true))))
    }
}
