plugins {
    id("com.android.application")
}

android {
    namespace = "com.ocsport.chaoxing"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.ocsport.chaoxing"
        minSdk = 26
        targetSdk = 36
        versionCode = 11
        versionName = "1.5.1"
    }

    signingConfigs {
        create("release") {
            storeFile = file("../keystore/xuexitong-helper.jks")
            storePassword = System.getenv("XUEXITONG_KEYSTORE_PASSWORD") ?: "xuexitong-helper-demo"
            keyAlias = System.getenv("XUEXITONG_KEY_ALIAS") ?: "xuexitong-helper"
            keyPassword = System.getenv("XUEXITONG_KEY_PASSWORD")
                ?: (System.getenv("XUEXITONG_KEYSTORE_PASSWORD") ?: "xuexitong-helper-demo")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles("proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            merges += "META-INF/xposed/*"
        }
    }
}

dependencies {
    compileOnly("io.github.libxposed:api:102.0.0")
}
