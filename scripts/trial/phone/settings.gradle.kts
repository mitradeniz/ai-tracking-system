// The phone's shared code as a program, for scripts/trial. Built by the trial itself, with mobile's own Gradle.
rootProject.name = "trial-phone"

pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
    }
    // The same versions as the app's.
    versionCatalogs {
        create("libs") { from(files("../../../mobile/gradle/libs.versions.toml")) }
    }
}
