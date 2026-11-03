package expo.modules.sharelitepinning

import java.security.MessageDigest
import java.security.cert.Certificate
import java.util.concurrent.ConcurrentHashMap

/**
 * Certificate pins for self-hosted ShareLite servers ("Hospedar"), keyed by
 * host. A pinned host is trusted only when it presents exactly that
 * certificate; every other host keeps the normal system verification.
 */
object PinStore {
  private val pins = ConcurrentHashMap<String, String>()

  fun set(host: String, fingerprint: String) {
    pins[host.lowercase()] = fingerprint.uppercase()
  }

  fun clear() = pins.clear()

  fun pinFor(host: String?): String? = host?.let { pins[it.lowercase()] }

  /** SHA-256 of the DER certificate, formatted "AB:CD:..." like Node's fingerprint256. */
  fun fingerprintOf(cert: Certificate): String =
    MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString(":") { "%02X".format(it) }
}
