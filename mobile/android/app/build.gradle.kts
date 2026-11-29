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
android {
    namespace = "ru.isdarkline.mysticego"
    compileSdk = 36
    defaultConfig {
        applicationId = "ru.isdarkline.mysticego"
        minSdk = 26
        targetSdk = 36
        versionCode = candidateCode ?: 1
        versionName = candidateTag ?: "0.1.0-alpha.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug"; versionNameSuffix = "-debug" }
        release { isMinifyEnabled = false }
    }
}
dependencies {
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.18.0")
    implementation("androidx.activity:activity:1.10.1")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
}
