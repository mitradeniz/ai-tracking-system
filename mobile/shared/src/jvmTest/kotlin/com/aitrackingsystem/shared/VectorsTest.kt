package com.aitrackingsystem.shared

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** protocol/vectors/envelope.json: TypeScript, Go and this read the same envelopes, and refuse the same ones for the same reason. */
class VectorsTest {
    private val v: JsonObject = run {
        var dir = File("").absoluteFile
        while (!File(dir, "protocol/vectors/envelope.json").exists()) dir = dir.parentFile
        Json.parseToJsonElement(File(dir, "protocol/vectors/envelope.json").readText()).jsonObject
    }
    private val now = v.getValue("now").jsonPrimitive.long
    private inline fun <reified T> read(e: JsonElement): T = Json.decodeFromJsonElement(e)
    private fun JsonObject.str(name: String) = getValue(name).jsonPrimitive.content
    private val key: Jwk = read(v.getValue("key").jsonObject.getValue("public"))
    private val sealer = Sealer(object : JcaCrypto() {
        override fun encPublicKeyX963() = x963Of(key)
        override fun agree(peerX963: ByteArray) = ByteArray(32)
    }, "d_AAAAAAAAAAAAAAAAAAAAAA")
    private val keys = listOf("key", "other").map { v.getValue(it).jsonObject }.associate { it.str("kid") to read<Jwk>(it.getValue("public")) }

    private fun check(c: JsonObject): Checked {
        // What cannot be taken apart is malformed.
        val e = runCatching { read<Envelope>(c.getValue("envelope")) }.getOrNull() ?: return Checked(null, "malformed envelope")
        return sealer.verify(e, keys::get, c.str("aud"), read(c.getValue("types")), c["now"]?.jsonPrimitive?.long ?: now)
    }

    @Test
    fun readsWhatTheOthersReadAndNothingElse() {
        val (valid, invalid) = listOf("valid", "invalid").map { k -> v.getValue(k).jsonArray.map { it.jsonObject } }
        assertTrue(valid.size >= 8 && invalid.size >= 60)
        for (c in valid) check(c).let {
            assertNull(it.error, c.str("name"))
            assertEquals(c["payload"], it.payload, c.str("name"))
        }
        for (c in invalid) assertEquals(c.str("error"), check(c).error, c.str("name"))
    }

    @Test
    fun readsTheSameRecords() {
        val records = v.getValue("records").jsonObject
        for (c in records.getValue("valid").jsonArray.map { it.jsonObject }) assertEquals(read<Jwk>(c.getValue("enc")), sealer.encKeyOf(read(c.getValue("record")), key, now), c.str("name"))
        for (c in records.getValue("invalid").jsonArray.map { it.jsonObject }) assertNull(sealer.encKeyOf(read(c.getValue("record")), key, now), c.str("name"))
    }

    @Test
    fun aKeyIsAPointOnTheCurve() {
        assertTrue(key.valid())
        assertEquals(false, key.copy(x = key.y, y = key.x).valid())
        val zero = "A".repeat(43)
        val root = "ZkhceA4vg9ckM71dhKBrtlQcKvMdrocXKL-FahdPk_Q"
        assertTrue(Jwk(x = zero, y = root).valid())
        // p itself is 0 again, and no coordinate.
        assertEquals(false, Jwk(x = "_____wAAAAEAAAAAAAAAAAAAAAD_______________8", y = root).valid())
        assertEquals(false, Jwk(x = zero, y = zero).valid())
    }
}
