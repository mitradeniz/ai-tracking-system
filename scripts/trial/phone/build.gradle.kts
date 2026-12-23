plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
}

/** The folder of the phone's shared code: mobile/shared, or an earlier version of it. */
val shared = file(providers.gradleProperty("shared").get())
/** Which of the two folders beside this file speaks to it: "now" or "first". */
val age = providers.gradleProperty("age").get()

layout.buildDirectory = file(providers.gradleProperty("out").get())

kotlin {
    jvm()
    sourceSets {
        commonMain {
            kotlin.srcDir(shared.resolve("src/commonMain/kotlin"))
            dependencies {
                implementation(libs.ktor.client.core)
                implementation(libs.kotlinx.serialization.json)
                implementation(libs.kotlinx.coroutines.core)
            }
        }
        jvmMain {
            for (from in listOf(shared.resolve("src/jvmMain/kotlin"), shared.resolve("src/jcaMain/kotlin"), file("src"), file(age))) kotlin.srcDir(from)
            // Clock.kt stands in for it, with a clock that can be wrong and the network code of Android.
            kotlin.exclude("**/Platform.jvm.kt")
            dependencies {
                implementation(libs.ktor.client.okhttp)
            }
        }
    }
}

/** What it takes to run it with "java -cp". */
tasks.register<Sync>("handset") {
    from(tasks.named("jvmJar"), configurations.named("jvmRuntimeClasspath"))
    into(layout.buildDirectory.dir("lib"))
}
