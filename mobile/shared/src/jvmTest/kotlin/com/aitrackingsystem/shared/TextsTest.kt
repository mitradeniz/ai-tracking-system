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
        // The iPhone's are taken by their name: Words.kt.
        assertEquals(en.keys.map { it.substringBefore('/') }.filterNot { it.endsWith("_apple") }.toSet(), used)
    }

    @Test
    fun theIPhoneHasItsOwnTextWhereTheFingerprintIsNamed() {
        val finger = Regex("fingerprint|parmak iz|parmağ", RegexOption.IGNORE_CASE)
        val slots = Regex("%[1-8]\\$[ds]")
        for (texts in listOf(en, tr)) for ((name, text) in texts) {
            if (name.endsWith("_apple")) {
                assertTrue(!finger.containsMatchIn(text) && "Android" !in text && "PIN" !in text, "$name: $text")
                assertEquals(slots.findAll(texts.getValue(name.removeSuffix("_apple"))).map { it.value }.toSet(), slots.findAll(text).map { it.value }.toSet(), name)
            } else {
                assertTrue("%9\$" !in text, "$name: only the iPhone's texts have that name")
                if (finger.containsMatchIn(text) || "Android" in text) assertTrue("${name}_apple" in texts, "$name has none for the iPhone")
            }
        }
    }

    @Test
    fun everyScreenTakesItsTextsFromWords() {
        // The library's own would say "fingerprint" on an iPhone too.
        val library = Regex("import org\\.jetbrains\\.compose\\.resources\\.(stringResource|getString|\\*)\\n")
        for (f in code) if ("androidMain" !in f.path && "androidHostTest" !in f.path) assertTrue(!library.containsMatchIn(f.readText()), f.name)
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
