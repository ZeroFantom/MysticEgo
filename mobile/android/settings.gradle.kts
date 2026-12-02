pluginManagement {
    val mode = providers.gradleProperty("mysticegoMavenMirror").orNull
    resolutionStrategy {
        eachPlugin {
            if (requested.id.id == "org.jetbrains.kotlin.android") {
                val version = requested.version
                if (version != null) {
                    require(version == "2.3.21") { "Kotlin plugin version requires dependency review" }
                    useModule("org.jetbrains.kotlin:kotlin-gradle-plugin:2.3.21")
                }
            }
        }
    }
    repositories {
        if (providers.gradleProperty("mysticegoMavenMirror").orNull == "local-rehearsal") {
            require(file("gradle/verification-metadata.xml").isFile)
            val root = file(".mysticego-local-maven")
            require(root.isDirectory) { "Verified local Maven rehearsal tree required" }
            maven { url = root.toURI() }
            check(size == 1) { "Local Maven rehearsal must not add network repositories" }
            println("Local Maven rehearsal: file repository only")
        } else {
        google()
        val central = when (mode) {
            null -> mavenCentral()
            "google", "google-eu", "google-asia", "central-legacy" -> {
                require(file("gradle/verification-metadata.xml").isFile) {
                    "Maven mirror requires reviewed Gradle verification metadata"
                }
                maven {
                    url = uri(when (providers.gradleProperty("mysticegoMavenMirror").get()) {
                        "google" -> "https://maven-central.storage-download.googleapis.com/maven2/"
                        "google-eu" -> "https://maven-central-eu.storage-download.googleapis.com/maven2/"
                        "google-asia" -> "https://maven-central-asia.storage-download.googleapis.com/maven2/"
                        "central-legacy" -> "https://repo1.maven.org/maven2/"
                        else -> error("Unsupported Maven mirror")
                    })
                }
            }
            else -> error("Unsupported Maven mirror: " + mode)
        }
        // Kotlin implementation is fetched from the selected Central source.
        // Do not accept an alternative implementation from Plugin Portal.
        exclusiveContent {
            forRepositories(central)
            filter {
                includeModule("org.jetbrains.kotlin", "kotlin-gradle-plugin")
            }
        }
        // The current Android and Kotlin plugins are published to Google
        // Maven/Central. The Portal redirects ordinary dependencies to Central;
        // it must not participate in the fixed mirror mode.
        if (mode == null) gradlePluginPortal()
        if (providers.gradleProperty("mysticegoMavenMirror").isPresent) {
            val expected = setOf(
                "https://dl.google.com/dl/android/maven2/",
                when (providers.gradleProperty("mysticegoMavenMirror").get()) {
                    "google" -> "https://maven-central.storage-download.googleapis.com/maven2/"
                    "google-eu" -> "https://maven-central-eu.storage-download.googleapis.com/maven2/"
                    "google-asia" -> "https://maven-central-asia.storage-download.googleapis.com/maven2/"
                    "central-legacy" -> "https://repo1.maven.org/maven2/"
                    else -> error("Unsupported Maven mirror")
                }
            )
            check(map { (it as org.gradle.api.artifacts.repositories.MavenArtifactRepository).url.toString().trimEnd('/') + "/" }.toSet() == expected) {
                "Unexpected plugin repository in fixed mirror mode"
            }
            println("Fixed mirror plugin repositories: Google Maven and exact selected Central endpoint only")
        }
        }
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        if (providers.gradleProperty("mysticegoMavenMirror").orNull == "local-rehearsal") {
            require(file("gradle/verification-metadata.xml").isFile)
            val root = file(".mysticego-local-maven")
            require(root.isDirectory) { "Verified local Maven rehearsal tree required" }
            maven { url = root.toURI() }
            check(size == 1) { "Local Maven rehearsal must not add network repositories" }
            println("Local Maven rehearsal: file repository only")
        } else {
        google()
        when (val mode = providers.gradleProperty("mysticegoMavenMirror").orNull) {
            null -> mavenCentral()
            "google", "google-eu", "google-asia", "central-legacy" -> {
                require(file("gradle/verification-metadata.xml").isFile) {
                    "Maven mirror requires reviewed Gradle verification metadata"
                }
                maven {
                    url = uri(when (providers.gradleProperty("mysticegoMavenMirror").get()) {
                        "google" -> "https://maven-central.storage-download.googleapis.com/maven2/"
                        "google-eu" -> "https://maven-central-eu.storage-download.googleapis.com/maven2/"
                        "google-asia" -> "https://maven-central-asia.storage-download.googleapis.com/maven2/"
                        "central-legacy" -> "https://repo1.maven.org/maven2/"
                        else -> error("Unsupported Maven mirror")
                    })
                }
            }
            else -> error("Unsupported Maven mirror: " + mode)
        }
        if (providers.gradleProperty("mysticegoMavenMirror").isPresent) {
            val expected = setOf(
                "https://dl.google.com/dl/android/maven2/",
                when (providers.gradleProperty("mysticegoMavenMirror").get()) {
                    "google" -> "https://maven-central.storage-download.googleapis.com/maven2/"
                    "google-eu" -> "https://maven-central-eu.storage-download.googleapis.com/maven2/"
                    "google-asia" -> "https://maven-central-asia.storage-download.googleapis.com/maven2/"
                    "central-legacy" -> "https://repo1.maven.org/maven2/"
                    else -> error("Unsupported Maven mirror")
                }
            )
            check(map { (it as org.gradle.api.artifacts.repositories.MavenArtifactRepository).url.toString().trimEnd('/') + "/" }.toSet() == expected) {
                "Unexpected dependency repository in fixed mirror mode"
            }
            println("Fixed mirror dependency repositories: Google Maven and exact selected Central endpoint only")
        }
        }
    }
}
rootProject.name = "MysticEgoMobile"
include(":app")
