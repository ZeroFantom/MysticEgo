pluginManagement {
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
