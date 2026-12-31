package com.aitrackingsystem.shared

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** What a release needs of the app. Here because this module's tests need no phone. */
class VersionTest {
    private val mobile = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "androidApp/src").exists() }

    @Test
    fun theAppHasTheProjectsVersion() {
        val project = Regex("\"version\": \"([^\"]+)\"").find(File(mobile.parentFile, "package.json").readText())!!.groupValues[1]
        val build = File(mobile, "androidApp/build.gradle.kts").readText()
        assertEquals(project, Regex("versionName = \"([^\"]+)\"").find(build)!!.groupValues[1])
        val (major, minor, patch) = project.substringBefore('-').split('.').map { it.toInt() }
        assertEquals(major * 10_000 + minor * 100 + patch, Regex("versionCode = (\\d+)").find(build)!!.groupValues[1].toInt(), "Android installs only a higher one over the one before")
        assertEquals(setOf(project), Regex("MARKETING_VERSION = ([^;]+);").findAll(xcode()).map { it.groupValues[1] }.toSet())
    }

    private fun xcode() = File(mobile, "iosApp/iosApp.xcodeproj/project.pbxproj").readText()

    /** The same for the iPhone: no hub without https in a release, and nobody's Apple team in the project. */
    @Test
    fun whatIsForTryingIsNotInAnIPhoneRelease() {
        assertTrue("NSAppTransportSecurity" in File(mobile, "iosApp/Info-Debug.plist").readText())
        assertTrue("NSAppTransportSecurity" !in File(mobile, "iosApp/Info.plist").readText())
        val plists = Regex("\\sINFOPLIST_FILE = \"?([^;\"]+)\"?;(?:(?!name = )[\\s\\S])*name = (\\w+);").findAll(xcode()).associate { it.groupValues[2] to it.groupValues[1] }
        assertEquals(mapOf("Debug" to "Info-Debug.plist", "Release" to "Info.plist"), plists)
        val teams = Regex("DEVELOPMENT_TEAM = ([^;]*);").findAll(xcode()).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("\"\""), teams, "a team is for whoever builds it, and stays on their computer")
    }

    /** What only a debug build has stays there, and no key or password stands in the build (release.sh looks at the finished app too). */
    @Test
    fun whatIsForTryingIsNotInARelease() {
        val main = File(mobile, "androidApp/src/main/AndroidManifest.xml").readText()
        assertEquals(listOf(".MainActivity", ".FillActivity", ".KeepActivity"), Regex("<activity\\s+android:name=\"([^\"]+)\"").findAll(main).map { it.groupValues[1] }.toList())
        val outside = Regex("<(activity|service|receiver|provider)\\s[^>]*android:exported=\"true\"[^>]*>").findAll(main).map { it.value }.toList()
        assertEquals(Regex("android:exported=\"true\"").findAll(main).count(), outside.size)
        assertEquals(listOf(".MainActivity", ".VaultFiller"), outside.map { Regex("android:name=\"([^\"]+)\"").find(it)!!.groupValues[1] }, "only the app's own screen can be started from outside")
        assertTrue("android:permission=\"android.permission.BIND_AUTOFILL_SERVICE\"" in outside[1], "and the filling in by the system alone")
        for (word in listOf("debuggable", "profileable", "networkSecurityConfig", "testOnly")) assertTrue(word !in main, word)
        assertTrue("android:usesCleartextTraffic=\"false\"" in main)
        val screens = File(mobile, "androidApp/src/debug/kotlin").walk().filter { it.extension == "kt" }.map { it.nameWithoutExtension }.toList()
        assertTrue(screens.size >= 2)
        val elsewhere = listOf("androidApp/src/main", "composeApp/src", "shared/src").flatMap { File(mobile, it).walk().filter { f -> f.extension in setOf("kt", "xml") && "Test" !in f.path } }
        for (f in elsewhere) for (s in screens) assertTrue(s !in f.readText(), "${f.name} knows $s")
        val build = File(mobile, "androidApp/build.gradle.kts").readText()
        for (word in listOf("Debuggable", "signingConfig", "storePassword", "keyPassword")) assertTrue(word !in build, word)
    }

    /** The person types their own hub's address: whoever builds the app must not find somebody else's in it. */
    @Test
    fun noRealAddressStandsInTheApp() {
        // "http://sn" is no address: LastPass writes it for a note.
        val general = Regex("sn|([\\w.-]+\\.)?example(\\.com|\\.org|\\.net)?|localhost|127\\.0\\.0\\.1|10\\.0\\.2\\.2|schemas\\.android\\.com")
        val files = listOf("androidApp/src", "composeApp/src", "shared/src", "iosApp/iosApp").flatMap { File(mobile, it).walk().filter { f -> f.extension in setOf("kt", "xml", "swift") && "Test" !in f.path && f.name != "SuffixList.kt" } }
        // That one is a public list of endings, with the address of its licence and of where it is from.
        assertTrue(files.size > 40)
        for (f in files) {
            val text = f.readText()
            for (m in Regex("https?://([\\w.-]+)").findAll(text)) assertTrue(general.matches(m.groupValues[1]), "${f.name}: ${m.value}")
            // Also without "https://".
            for (m in Regex("\\bhub\\.[a-z][\\w-]*\\.(?:com|net|org|dev|app|io)\\b").findAll(text)) assertTrue(general.matches(m.value), "${f.name}: ${m.value}")
        }
    }
}
