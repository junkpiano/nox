# secp256k1-kmp finds its JNI loader by name (Class.forName), so R8 would
# otherwise remove it, and signing fails at launch.
-keep class fr.acinq.secp256k1.** { *; }
