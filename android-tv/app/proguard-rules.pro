# Gson reflects over the protocol data classes.
-keepattributes Signature, *Annotation*, InnerClasses, EnclosingMethod
-keep class com.d6.remote.** { *; }
-keep class com.google.gson.** { *; }

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
