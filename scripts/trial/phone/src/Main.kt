package com.aitrackingsystem.shared

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Properties
import kotlin.system.exitProcess

/**
 * The phone without its screens: the app's own shared code, asked in lines of JSON ({"id":1,"do":"later",…}) and
 * answering in lines of JSON ({"id":1,"value":true}); what its screens would show comes as {"shown":{…}}.
 * Its keys and settings are in the folder given, so that it can be closed and opened again.
 */
interface Handset {
    /** Comes when what is shown has changed. */
    val changes: Flow<*>
    fun shown(): JsonObject
    fun register(url: String, name: String, code: String, hubId: String)
    /** Null: this version cannot say how it went. */
    suspend fun later(project: String, task: String, at: Long): Boolean?
    suspend fun write(project: String, text: String, images: List<ByteArray>): Boolean
    suspend fun image(project: String, id: String): ByteArray?
    fun foreground(on: Boolean)
}

/** A phone keeps these in its Keystore; here they are files of the trial's own folder. */
private class KeyFile(private val file: File) {
    val pair: KeyPair = if (file.exists()) {
        val (private, public) = file.readLines().map(Base64Url::decode)
        KeyFactory.getInstance("EC").run { KeyPair(generatePublic(X509EncodedKeySpec(public)), generatePrivate(PKCS8EncodedKeySpec(private))) }
    } else {
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().also {
            file.writeText(listOf(it.private, it.public).joinToString("\n") { k -> Base64Url.encode(k.encoded) })
        }
    }
    val point: ByteArray get() {
        fun fixed(n: java.math.BigInteger) = n.toByteArray().dropWhile { it == 0.toByte() }.toByteArray().let { ByteArray(32 - it.size) + it }
        return (pair.public as ECPublicKey).w.let { byteArrayOf(4) + fixed(it.affineX) + fixed(it.affineY) }
    }
}

class FileSigner(dir: File) : DeviceSigner {
    private val key = KeyFile(File(dir, "sign.key"))
    override val requiresPerson = false
    override fun publicKeyX963() = key.point
    override fun sign(data: ByteArray): ByteArray = Signature.getInstance("SHA256withECDSA").run { initSign(key.pair.private); update(data); sign() }
}

class FileCrypto(dir: File) : JcaCrypto() {
    private val key = KeyFile(File(dir, "enc.key"))
    override fun encPublicKeyX963() = key.point
    override fun agree(peerX963: ByteArray) = agreeWith(key.pair.private, peerX963, null)
}

class FilePrefs(private val file: File) : Prefs {
    private val all = Properties().apply { if (file.exists()) file.inputStream().use(::load) }

    @Synchronized
    override fun get(key: String): String? = all.getProperty(key)

    @Synchronized
    override fun set(key: String, value: String?) {
        if (value == null) all.remove(key) else all.setProperty(key, value)
        file.outputStream().use { all.store(it, null) }
    }
}

private val out = System.out

/** One line at a time, each made when it is its turn: what is shown never goes back to something older. */
private fun say(line: () -> JsonObject) = synchronized(out) {
    out.println(line().toString())
    out.flush()
}

fun main(args: Array<String>) = runBlocking(Dispatchers.Default) {
    val dir = File(args[0]).apply { mkdirs() }
    clockIsOff = args.getOrNull(1)?.toLong() ?: 0
    val phone = handset(dir)
    launch { phone.changes.collect { say { buildJsonObject { put("shown", phone.shown()) } } } }
    while (true) {
        val line = readlnOrNull() ?: exitProcess(0)
        val o = Json.parseToJsonElement(line).jsonObject
        fun text(name: String) = o.getValue(name).jsonPrimitive.content
        launch {
            val answer: Result<JsonElement> = runCatching {
                when (val what = text("do")) {
                    "register" -> JsonNull.also { phone.register(text("url"), text("name"), text("code"), text("hubId")) }
                    "later" -> JsonPrimitive(phone.later(text("project"), text("task"), o.getValue("at").jsonPrimitive.long))
                    "write" -> JsonPrimitive(phone.write(text("project"), text("text"), o["images"]?.jsonArray.orEmpty().map { File(it.jsonPrimitive.content).readBytes() }))
                    "image" -> JsonPrimitive(phone.image(text("project"), text("image"))?.also { File(text("to")).writeBytes(it) }?.size)
                    "foreground" -> JsonNull.also { phone.foreground(text("on") == "true") }
                    "clock" -> JsonNull.also { clockIsOff = o["ms"]?.jsonPrimitive?.longOrNull ?: 0 }
                    else -> error("unknown: $what")
                }
            }
            say {
                buildJsonObject {
                    put("id", o.getValue("id"))
                    put("shown", phone.shown())
                    answer.onSuccess { put("value", it) }.onFailure { put("error", it.toString()) }
                }
            }
        }
    }
}
