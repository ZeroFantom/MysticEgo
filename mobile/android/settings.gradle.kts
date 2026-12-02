pluginManagement {
    val mode = providers.gradleProperty("mysticegoMavenMirror").orNull
    repositories {
        google()
        val central = when (mode) {
            null -> mavenCentral()
            "google" -> {
                require(file("gradle/verification-metadata.xml").isFile) {
                    "Maven mirror requires reviewed Gradle verification metadata"
                }
                maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
            }
            else -> error("Unsupported Maven mirror: " + mode)
        }
        // Plugin Portal can serve a separately generated marker POM for the
        // same Kotlin coordinates. Never silently choose alternate metadata.
        exclusiveContent {
            forRepositories(central)
            filter {
                includeModule("org.jetbrains.kotlin.android", "org.jetbrains.kotlin.android.gradle.plugin")
            }
        }
        // The current Android and Kotlin plugins are published to Google
        // Maven/Central. The Portal redirects ordinary dependencies to Central;
        // it must not participate in the fixed mirror mode.
        if (mode == null) gradlePluginPortal()
        if (mode == "google") {
            val expected = setOf(
                "https://dl.google.com/dl/android/maven2/",
                "https://maven-central.storage-download.googleapis.com/maven2/"
            )
            check(map { (it as org.gradle.api.artifacts.repositories.MavenArtifactRepository).url.toString().trimEnd('/') + "/" }.toSet() == expected) {
                "Unexpected plugin repository in fixed mirror mode"
            }
            println("Fixed mirror plugin repositories: Google Maven and Google Cloud Central mirror only")
        }
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        when (val mode = providers.gradleProperty("mysticegoMavenMirror").orNull) {
            null -> mavenCentral()
            "google" -> {
                require(file("gradle/verification-metadata.xml").isFile) {
                    "Maven mirror requires reviewed Gradle verification metadata"
                }
                maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
            }
            else -> error("Unsupported Maven mirror: " + mode)
        }
        if (providers.gradleProperty("mysticegoMavenMirror").orNull == "google") {
            val expected = setOf(
                "https://dl.google.com/dl/android/maven2/",
                "https://maven-central.storage-download.googleapis.com/maven2/"
            )
            check(map { (it as org.gradle.api.artifacts.repositories.MavenArtifactRepository).url.toString().trimEnd('/') + "/" }.toSet() == expected) {
                "Unexpected dependency repository in fixed mirror mode"
            }
            println("Fixed mirror dependency repositories: Google Maven and Google Cloud Central mirror only")
        }
    }
}
rootProject.name = "MysticEgoMobile"
include(":app")
