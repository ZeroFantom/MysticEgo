plugins { id("com.android.application") }

// This debug-only module never inherits the phone, accounts, remote inference,
// network permissions or dependencies of the installed Android client.
android {
    namespace = "ru.isdarkline.mysticego"
    compileSdk = 36
    defaultConfig {
        applicationId = "ru.isdarkline.mysticego.debug.minivrm"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0-mini"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets.getByName("main") {
        java.srcDir("build/generated/miniSources")
        res.srcDir("../app/src/main/res")
        assets.srcDir("build/generated/miniAssets")
    }
}
androidComponents {
    beforeVariants(selector().withBuildType("release")) { it.enable = false }
}
dependencies { testImplementation("junit:junit:4.13.2") }
