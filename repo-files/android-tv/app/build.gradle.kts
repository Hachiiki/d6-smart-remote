import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val relayWsUrl: String = (project.findProperty("relayWsUrl") as String?)
    ?: System.getenv("RELAY_WS_URL")
    ?: ""
val escapedRelayUrl = relayWsUrl.replace("\\", "\\\\").replace("\"", "\\\"")

// ---------------------------------------------------------------------------
// Stable release signing (since v1.1.2)
//
// Releases before v1.1.2 were debug builds signed with whatever ephemeral
// debug keystore the CI runner generated that day — every APK got a different
// signature, so Android refused in-app updates over an installed version
// ("App not installed") and each release had to be installed over a deleted
// app. Since v1.1.2 all release APKs are signed with one dedicated key stored
// base64-encoded in keystore/d6-release.keystore.b64, so CI can sign
// reproducibly without a secret store. The binary keystore is decoded here on
// first use and is gitignored (*.keystore in .gitignore).
// ---------------------------------------------------------------------------
val keystoreB64 = rootProject.file("keystore/d6-release.keystore.b64")
val keystoreFile = rootProject.file("keystore/d6-release.keystore")
if (!keystoreFile.exists() && keystoreB64.exists()) {
    keystoreFile.parentFile.mkdirs()
    keystoreFile.writeBytes(Base64.getMimeDecoder().decode(keystoreB64.readText()))
}
val keystoreStorePassword: String = System.getenv("D6_STORE_PASSWORD") ?: "d6-remote-release"
val keystoreKeyPassword: String = System.getenv("D6_KEY_PASSWORD") ?: keystoreStorePassword

android {
    namespace = "com.d6.remote"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.d6.remote"
        minSdk = 26
        targetSdk = 33
        versionCode = 6
        versionName = "1.1.2"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "RELAY_WS_URL", "\"$escapedRelayUrl\"")
        buildConfigField("int", "PROTOCOL_VERSION", "1")
    }

    signingConfigs {
        create("release") {
            if (keystoreFile.exists()) {
                storeFile = keystoreFile
                storePassword = keystoreStorePassword
                keyAlias = "d6release"
                keyPassword = keystoreKeyPassword
            }
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (keystoreFile.exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.code.gson:gson:2.11.0")

    testImplementation("junit:junit:4.13.2")

    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.6.1")
}
