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
    }

    /** The person types their own hub's address: whoever builds the app must not find somebody else's in it. */
    @Test
    fun noRealAddressStandsInTheApp() {
        val general = Regex("([\\w.-]+\\.)?example(\\.com|\\.org|\\.net)?|localhost|127\\.0\\.0\\.1|10\\.0\\.2\\.2|schemas\\.android\\.com")
        val files = listOf("androidApp/src", "composeApp/src", "shared/src").flatMap { File(mobile, it).walk().filter { f -> f.extension in setOf("kt", "xml", "swift") && "Test" !in f.path } }
        assertTrue(files.size > 40)
        for (f in files) {
            val text = f.readText()
            for (m in Regex("https?://([\\w.-]+)").findAll(text)) assertTrue(general.matches(m.groupValues[1]), "${f.name}: ${m.value}")
            // Also without "https://".
            for (m in Regex("\\bhub\\.[a-z][\\w-]*\\.(?:com|net|org|dev|app|io)\\b").findAll(text)) assertTrue(general.matches(m.value), "${f.name}: ${m.value}")
        }
    }
}
