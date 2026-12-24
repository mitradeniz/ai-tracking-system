package com.aitrackingsystem.shared

import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The app's texts (mobile/composeApp): whole in both languages. Here because this module's tests need no phone. */
class TextsTest {
    private val app = File(generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "composeApp/src").exists() }, "composeApp/src")

    /** "name" or "name/one" → the text. */
    private fun texts(folder: String): Map<String, String> {
        val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(app, "commonMain/composeResources/$folder/strings.xml")).documentElement
        fun all(tag: String) = root.getElementsByTagName(tag).let { l -> (0 until l.length).map { l.item(it) as Element } }
        val found = all("string").map { it.getAttribute("name") to it.textContent } +
            all("item").map { "${(it.parentNode as Element).getAttribute("name")}/${it.getAttribute("quantity")}" to it.textContent }
        assertEquals(found.size, found.toMap().size, "a name is there twice in $folder")
        return found.toMap()
    }

    private val en = texts("values")
    private val tr = texts("values-tr")
    private val code = app.walk().filter { it.extension == "kt" }.toList()

    @Test
    fun bothLanguagesHaveEveryText() {
        assertTrue(en.size > 100)
        assertEquals(en.keys, tr.keys)
        for ((name, text) in en + tr) assertTrue(text.isNotBlank(), "$name is empty")
        val slots = Regex("%\\d\\$[ds]")
        for (name in en.keys) assertEquals(slots.findAll(en.getValue(name)).map { it.value }.toSortedSet(), slots.findAll(tr.getValue(name)).map { it.value }.toSortedSet(), name)
    }

    @Test
    fun everyTextIsUsed() {
        val used = Regex("Res\\.(?:string|plurals)\\.(\\w+)").let { r -> code.flatMap { f -> r.findAll(f.readText()).map { it.groupValues[1] } } }.toSet()
        assertEquals(en.keys.map { it.substringBefore('/') }.toSet(), used)
    }

    @Test
    fun noTextIsWrittenInTheCode() {
        // A text given to something that shows it, with a letter outside "${...}" and "$name".
        val shown = Regex("\\b(?:Text|Title|Small|MainButton|LineButton|PlainButton|BackTo)\\(\\s*\"([^\"]*)\"")
        for (f in code) for (m in shown.findAll(f.readText())) {
            assertTrue(m.groupValues[1].replace(Regex("\\$\\{[^}]*\\}|\\$\\w+"), "").none { it.isLetter() }, "${f.name}: ${m.value}")
        }
    }
}
