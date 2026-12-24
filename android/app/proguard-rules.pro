# WebRTC's C++ part looks these up by name, the moment it starts. The library doesn't say so itself, and without them the app crashes there.
-keep class org.webrtc.** { *; }
-keep class org.jni_zero.** { *; }
-dontwarn org.webrtc.**
-dontwarn org.jni_zero.**
-keepattributes SourceFile,LineNumberTable
