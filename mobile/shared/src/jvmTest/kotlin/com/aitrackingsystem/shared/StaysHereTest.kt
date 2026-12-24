package com.aitrackingsystem.shared

import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.Test
import kotlin.test.assertEquals

/** What Android is told about copies of the app's data, and names of the computer's app that this one repeats. */
class StaysHereTest {
    private val mobile = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "androidApp/src").exists() }
    private fun xml(path: String): Element = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(mobile, "androidApp/src/main/$path")).documentElement
    private fun Element.all(tag: String) = getElementsByTagName(tag).let { l -> (0 until l.length).map { l.item(it) as Element } }

    /** Neither into a backup nor to another phone. A section that is not there would mean "everything". */
    @Test
    fun nothingGoesToAnotherPhone() {
        val app = xml("AndroidManifest.xml").all("application").single()
        assertEquals("false", app.getAttribute("android:allowBackup"))
        assertEquals("@xml/stays_here", app.getAttribute("android:dataExtractionRules"))
        val rules = xml("res/xml/stays_here.xml")
        val places = setOf("root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref")
        for (way in listOf("cloud-backup", "device-transfer", "cross-platform-transfer")) {
            val section = rules.all(way).single()
            assertEquals(emptyList(), section.all("include"))
            assertEquals(places.associateWith { "." }, section.all("exclude").associate { it.getAttribute("domain") to it.getAttribute("path") }, way)
        }
    }

    @Test
    fun knowsTheNamesOfTheTools() {
        val list = Regex("CLI_NAMES = \\{(.*?)\\n\\}", RegexOption.DOT_MATCHES_ALL).find(File(mobile, "../packages/core/src/limit.ts").readText())!!.groupValues[1]
        val names = Regex("(?m)^  \\w+: \"([^\"]+)\",$").findAll(list).map { it.groupValues[1] }.toList()
        assertEquals(list.trim().lines().size, names.size, "each line of the list was read")
        assertEquals(names.toSet(), Reason.clis)
    }
}
