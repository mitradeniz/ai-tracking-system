plugins {
    alias(libs.plugins.androidApplication)
    alias(libs.plugins.composeCompiler)
}

android {
    namespace = "com.aitrackingsystem.app"
    compileSdk {
        version = release(libs.versions.android.compileSdk.get().toInt()) { minorApiLevel = libs.versions.android.compileSdkMinor.get().toInt() }
    }
    defaultConfig {
        applicationId = "com.aitrackingsystem.app"
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.targetSdk.get().toInt()
        // The version of the whole project (package.json). The code is made from it, 1.2.3 → 10203, so that each version
        // can be installed over the one before.
        versionCode = 300
        versionName = "0.3.0"
    }
    // The contract's example board, for ExampleActivity (src/debug).
    sourceSets.getByName("debug").assets.directories.add("../../protocol/vectors")
}

dependencies {
    implementation(project(":composeApp"))
    implementation(libs.androidx.activity.compose)
    // The gallery of the eye and the example (src/debug).
    debugImplementation(libs.compose.foundation)
    debugImplementation(libs.compose.material3)
    debugImplementation(libs.kotlinx.serialization.json)
}
