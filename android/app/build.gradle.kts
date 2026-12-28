import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// One version for the website and the app: the one in package.json. 5.2.0 becomes 50200.
val site = Regex("\"version\": \"(\\d+)\\.(\\d+)\\.(\\d+)\"").find(rootDir.resolve("../package.json").readText())!!.groupValues.drop(1).map(String::toInt)
// A second build of the same version needs a higher number for the Play Store: -Pagain=1
val again = providers.gradleProperty("again").orNull?.toInt() ?: 0

android {
    namespace = "me.sumitlabs.humtaal"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = "me.sumitlabs.humtaal"
        minSdk = 26 // Android 8
        targetSdk = 36
        versionCode = site[0] * 10000 + site[1] * 100 + site[2] * 10 + again
        versionName = site.joinToString(".")
        buildConfigField("String", "SITE", "\"https://sumit-labs.me\"")
        buildConfigField("String", "LIVE", "\"https://jamroom-live.onrender.com\"")
        buildConfigField("String", "PLAYER", "\"https://www.youtube.com/iframe_api\"")
        manifestPlaceholders["host"] = "sumit-labs.me"
        manifestPlaceholders["site"] = "https://sumit-labs.me"
        resValue("string", "statements", "[{\\\"relation\\\": [\\\"delegate_permission/common.handle_all_urls\\\"], \\\"target\\\": {\\\"namespace\\\": \\\"web\\\", \\\"site\\\": \\\"https://sumit-labs.me\\\"}}]")
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") } // every phone, also the small ones that still run on 32 bits
            // Signed afterwards, with a key that isn't in this repository (see README.md).
        }
        // The same app, but for the site on the computer that runs the tests (tests/android).
        create("trial") {
            initWith(getByName("release"))
            isDebuggable = true
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
            ndk { abiFilters.clear(); abiFilters += listOf("x86_64", "arm64-v8a") } // a virtual phone, and yours
            buildConfigField("String", "SITE", "\"http://localhost:4400\"")
            buildConfigField("String", "LIVE", "\"http://localhost:4400\"")
            buildConfigField("String", "PLAYER", "\"http://localhost:4403/iframe_api\"") // a stand-in: YouTube doesn't play for test computers
            manifestPlaceholders["host"] = "localhost"
            manifestPlaceholders["site"] = "https://localhost:4443" // the same server behind an encrypted door, because links have to be https
        }
    }
    buildFeatures { buildConfig = true; resValues = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging { jniLibs { useLegacyPackaging = true } } // squeezed: half the size to download
    lint {
        warningsAsErrors = true
        disable += setOf("GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable", "OldTargetApi") // versions change when we decide to
        disable += "ChromeOsAbiSupport" // a Chromebook has the site in its own Chrome, which can share screens by itself
    }
    testOptions { unitTests.isReturnDefaultValues = true }
}
kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17; allWarningsAsErrors = true } }

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0") // the site, full screen, in the phone's own browser
    implementation("io.github.webrtc-sdk:android:150.7871.10")                   // the screen, straight to whoever watches
    implementation("com.squareup.okhttp3:okhttp:4.12.0")                         // the line to the live server
    implementation("androidx.core:core-ktx:1.17.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
