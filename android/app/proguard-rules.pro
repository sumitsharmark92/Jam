# WebRTC's own code calls these from C++, by name.
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**
-keepattributes SourceFile,LineNumberTable
