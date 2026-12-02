pluginManagement {
    repositories {
        google()
        val central = when (val mode = providers.gradleProperty("mysticegoMavenMirror").orNull) {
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
        gradlePluginPortal()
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
    }
}
rootProject.name = "MysticEgoMobile"
include(":app")
