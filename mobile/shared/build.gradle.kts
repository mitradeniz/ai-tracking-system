plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.androidMultiplatformLibrary)
}

// Off unless asked for: see gradle.properties.
val ios = providers.gradleProperty("aitrack.ios").get().toBoolean()

kotlin {
    android {
        namespace = "com.aitrackingsystem.shared"
        compileSdk {
            version = release(libs.versions.android.compileSdk.get().toInt()) { minorApiLevel = libs.versions.android.compileSdkMinor.get().toInt() }
        }
        minSdk = libs.versions.android.minSdk.get().toInt()
    }
    // The JVM target runs the protocol tests on a computer: ./gradlew :shared:jvmTest
    jvm()
    if (ios) {
        listOf(iosArm64(), iosSimulatorArm64()).forEach {
            it.binaries.framework {
                baseName = "Shared"
                isStatic = true
            }
        }
    }

    sourceSets {
        // Java's cryptography, the same on Android and on the JVM: a source of both.
        androidMain { kotlin.srcDir("src/jcaMain/kotlin") }
        jvmMain { kotlin.srcDir("src/jcaMain/kotlin") }
        commonMain.dependencies {
            implementation(libs.ktor.client.core)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.kotlinx.coroutines.core)
        }
        commonTest.dependencies {
            implementation(libs.kotlin.test)
        }
        // A hub for vaults that both the engine's tests and the screens' (composeApp) use.
        jvmTest { kotlin.srcDir("src/vaultTest/kotlin") }
        jvmTest.dependencies {
            implementation(libs.kotlin.test)
            // Time that does not depend on how busy the computer is.
            implementation(libs.kotlinx.coroutines.test)
        }
        androidMain.dependencies {
            implementation(libs.ktor.client.okhttp)
            implementation(libs.kotlinx.coroutines.android)
        }
        if (ios) iosMain.dependencies {
            implementation(libs.ktor.client.darwin)
        }
        jvmMain.dependencies {
            implementation(libs.ktor.client.java)
        }
    }
}

// Read by the tests and not seen by Gradle otherwise: a change there runs them again.
tasks.withType<Test>().configureEach {
    inputs.dir(rootDir.resolve("../protocol/vectors")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootDir.resolve("composeApp/src")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootDir.resolve("androidApp/src")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(rootDir.resolve("../packages/core/src/limit.ts")).withPathSensitivity(PathSensitivity.RELATIVE)
}
