-dontwarn io.github.libxposed.**
-keep class com.ocsport.chaoxing.ModuleMain { *; }
-keep class com.ocsport.chaoxing.OcsBridge { *; }
-keep,allowoptimization,allowobfuscation public class * extends io.github.libxposed.api.XposedModule {
    public <init>();
}
-keepattributes *Annotation*
