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
val miniVrm = providers.gradleProperty("mysticegoMiniVrm").orNull == "true"
val canonicalHost = "orchestra.isdarkline.ru"
val labHost = providers.gradleProperty("mysticegoDebugHost").orNull
val dnsLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
require(!miniVrm || labHost == null) { "Offline Mini VRM and hosted lab are distinct previews" }
if (labHost != null) {
    val labels = labHost.split('.')
    require(labHost.length <= 253 && labels.size >= 2 && labels.all { dnsLabel.matches(it) }
            && labels.last().any { it in 'a'..'z' } && labHost != canonicalHost) {
        "mysticegoDebugHost must be a separate lowercase DNS hostname without port, path or credentials"
    }
}
android {
    buildFeatures { buildConfig = true }
    namespace = "ru.isdarkline.mysticego"
    compileSdk = 36
    defaultConfig {
        applicationId = "ru.isdarkline.mysticego"
        buildConfigField("String", "PANEL_HOST", "\"$canonicalHost\"")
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
    if (miniVrm) {
        sourceSets.getByName("debug") {
            manifest.srcFile("src/mini/AndroidManifest.xml")
            java.srcDir("src/mini/java")
            assets.srcDir("build/generated/miniAssets")
        }
        sourceSets.maybeCreate("testDebug").java.srcDir("src/miniTest/java")
    }
    buildTypes {
        debug {
            applicationIdSuffix = if (miniVrm) ".debug.minivrm" else ".debug"
            versionNameSuffix = if (miniVrm) "-mini-debug" else "-debug"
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
}
