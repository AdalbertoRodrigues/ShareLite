package expo.modules.sharelitepinning

import android.annotation.SuppressLint
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetSocketAddress
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

class SharelitePinningModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SharelitePinning")

    Function("setPin") { host: String, fingerprint: String -> PinStore.set(host, fingerprint) }

    Function("clearPins") { PinStore.clear() }

    // Fingerprint of the certificate a server presents, read without trusting
    // it (only compared with the invite), or null when unreachable. Lets the
    // app tell "wrong certificate" apart from "server offline".
    AsyncFunction("presentedFingerprint") { host: String, port: Int ->
      presentedFingerprint(host, port)
    }
  }

  @SuppressLint("CustomX509TrustManager", "TrustAllX509TrustManager")
  private fun presentedFingerprint(host: String, port: Int): String? {
    val capture = object : X509TrustManager {
      var leaf: X509Certificate? = null
      override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
      override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        leaf = chain.firstOrNull()
      }
      override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }
    return try {
      val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(capture), null) }
      val raw = java.net.Socket()
      raw.connect(InetSocketAddress(host, port), 5000)
      raw.soTimeout = 5000
      (tls.socketFactory.createSocket(raw, host, port, true) as SSLSocket).use { it.startHandshake() }
      capture.leaf?.let { PinStore.fingerprintOf(it) }
    } catch (e: Exception) {
      capture.leaf?.let { PinStore.fingerprintOf(it) }
    }
  }
}
