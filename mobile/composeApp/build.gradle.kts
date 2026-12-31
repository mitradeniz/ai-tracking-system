plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.androidMultiplatformLibrary)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.composeCompiler)
}

// Off unless asked for: see gradle.properties.
val ios = providers.gradleProperty("aitrack.ios").get().toBoolean()

kotlin {
    android {
        namespace = "com.aitrackingsystem.app.ui"
        compileSdk {
            version = release(libs.versions.android.compileSdk.get().toInt()) { minorApiLevel = libs.versions.android.compileSdkMinor.get().toInt() }
        }
        minSdk = libs.versions.android.minSdk.get().toInt()
        // The fonts and texts in composeResources go into the app.
        androidResources { enable = true }
        // What needs Android, tested without a phone: ./gradlew :composeApp:testAndroidHostTest
        withHostTest { isIncludeAndroidResources = true }
    }
    if (ios) {
        listOf(iosArm64(), iosSimulatorArm64()).forEach {
            it.binaries.framework {
                baseName = "ComposeApp"
                isStatic = true
                export(project(":shared"))
            }
        }
    }

    sourceSets {
        commonMain.dependencies {
            api(project(":shared"))
            implementation(libs.compose.runtime)
            implementation(libs.compose.foundation)
            implementation(libs.compose.material3)
            implementation(libs.compose.ui)
            implementation(libs.compose.components.resources)
        }
        androidMain.dependencies {
            implementation(libs.androidx.activity.compose)
        }
        getByName("androidHostTest").kotlin.srcDir("../shared/src/vaultTest/kotlin")
        getByName("androidHostTest").dependencies {
            implementation(libs.kotlin.test.junit)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.robolectric)
        }
    }
}

compose.resources {
    packageOfResClass = "com.aitrackingsystem.app.res"
}

// Android's own code and the vault's keys in one process: with Gradle's 512 MB it ran out of memory, and then stood still.
tasks.withType<Test>().configureEach { maxHeapSize = "1536m" }

// The Android plugin wants the installable app in a module of its own (androidApp). The screens are
// here, so building them still gives the app: ./gradlew :composeApp:assembleDebug
tasks.register("assembleDebug") {
    group = "build"
    description = "Builds the Android app (androidApp) with these screens."
    dependsOn(":androidApp:assembleDebug")
}
