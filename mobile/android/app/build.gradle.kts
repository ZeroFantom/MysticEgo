import java.security.MessageDigest

plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
kotlin { jvmToolchain(17) }
// Release candidates carry the exact ecosystem tag and an explicitly approved
// monotonically increasing Android version code. Local/debug defaults are unchanged.
val candidateTag = providers.gradleProperty("mysticegoReleaseTag").orNull
val candidateCodeRaw = providers.gradleProperty("mysticegoReleaseCode").orNull
val candidateCode = candidateCodeRaw?.toIntOrNull()
require((candidateTag == null) == (candidateCodeRaw == null)) { "Provide both Android release tag and code" }
if (candidateTag != null) {
    require(Regex("^v[0-9]+\\.[0-9]+\\.[0-9]+-beta\\.[0-9]+-r[0-9]+(\\.[0-9]+)+$").matches(candidateTag)) { "Invalid MysticEgo release tag" }
    require(candidateCode != null && candidateCode in 2..2100000000) { "Invalid Android release code" }
}
// Opt-in only after domain association and server-side Android origin review.
val passkeyCert = providers.gradleProperty("mysticegoPasskeyCertificateSha256").orNull
require(passkeyCert == null || Regex("^[A-F0-9]{64}$").matches(passkeyCert)) {
    "Passkey certificate must be an uppercase SHA-256 fingerprint without separators"
}
val canonicalHost = "orchestra.isdarkline.ru"
val labHost = providers.gradleProperty("mysticegoDebugHost").orNull
val dnsLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
if (labHost != null) {
    val labels = labHost.split('.')
    require(labHost.length <= 253 && labels.size >= 2 && labels.all { dnsLabel.matches(it) }
            && labels.last().any { it in 'a'..'z' } && labHost != canonicalHost) {
        "mysticegoDebugHost must be a separate lowercase DNS hostname without port, path or credentials"
    }
}
// Shared source only. No Mini application plugin, launcher or separate installation.
val integratedMini = providers.gradleProperty("mysticegoUnifiedMini").orNull == "true"
// Opt-in JVM rendering. No test runtime or fixture is included in an APK.
val nativeUiTests = providers.gradleProperty("mysticegoNativeUiTests").orNull == "true"
android {
    if (nativeUiTests) {
        sourceSets.getByName("test").java.srcDir("src/uiTest/java")
        testOptions.unitTests.isIncludeAndroidResources = true
    }
    sourceSets.getByName("main").java.srcDir("../mini/src/main/java")
    sourceSets.getByName("test").java.srcDir("../mini/src/test/java")
    if (integratedMini) sourceSets.getByName("main").assets.srcDir("build/generated/miniAssets")
    buildFeatures { buildConfig = true }
    namespace = "ru.isdarkline.mysticego"
    compileSdk = 36
    defaultConfig {
        applicationId = "ru.isdarkline.mysticego"
        buildConfigField("String", "PANEL_HOST", "\"$canonicalHost\"")
        buildConfigField("boolean", "HAS_MINI", integratedMini.toString())
        minSdk = 26
        targetSdk = 36
        buildConfigField("String", "PASSKEY_CERT_SHA256", "\""+(passkeyCert ?: "")+"\"")
        versionCode = candidateCode ?: 1
        versionName = candidateTag ?: "0.1.0-alpha.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            if (labHost != null) {
                val digest = MessageDigest.getInstance("SHA-256").digest(labHost.toByteArray(Charsets.US_ASCII))
                val hostId = digest.take(16).joinToString("") { "%02x".format(it) }
                applicationIdSuffix = ".debug.lab$hostId"
                versionNameSuffix = "-lab"
                buildConfigField("String", "PANEL_HOST", "\"$labHost\"")
            }
        }
        release { isMinifyEnabled = false }
    }
}
dependencies {
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.18.0")
    implementation("androidx.activity:activity:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.credentials:credentials:1.6.0-beta02")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0-beta02")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
    if (nativeUiTests) testImplementation("org.robolectric:robolectric:4.15.1")
}

if (integratedMini) {
    val checkMiniAssets by tasks.registering {
        val assets = layout.buildDirectory.dir("generated/miniAssets")
        inputs.dir(assets).optional()
        doLast {
            val root = assets.get().asFile
            require(root.resolve("source-revision.txt").takeIf { it.isFile }?.readText()?.trim() ==
                "0d362f8a46957b23b331e1270ccf518021c9ab4a"
                && listOf("index.html", "mini.css", "mini.js").all { root.resolve("mini/$it").length() > 0 }) {
                "Run mobile/android/prepare-mini-assets.sh before building with -PmysticegoUnifiedMini=true"
            }
        }
    }
    tasks.named("preBuild").configure { dependsOn(checkMiniAssets) }
}
