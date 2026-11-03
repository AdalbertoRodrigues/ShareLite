package expo.modules.sharelitepinning

import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import java.net.Socket
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient

/** System trust, except for pinned hosts, which must present the pinned certificate. */
class PinningTrustManager(private val system: X509TrustManager) : X509ExtendedTrustManager() {
  private fun checkPinned(chain: Array<X509Certificate>, host: String?): Boolean {
    val pin = PinStore.pinFor(host) ?: return false
    if (chain.isEmpty() || PinStore.fingerprintOf(chain[0]) != pin) {
      throw CertificateException("ShareLite: certificate does not match the invite for $host")
    }
    return true
  }

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) {
    val host = (socket as? SSLSocket)?.handshakeSession?.peerHost ?: socket?.inetAddress?.hostAddress
    if (checkPinned(chain, host)) return
    if (system is X509ExtendedTrustManager) system.checkServerTrusted(chain, authType, socket)
    else system.checkServerTrusted(chain, authType)
  }

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) {
    val host = engine?.handshakeSession?.peerHost ?: engine?.peerHost
    if (checkPinned(chain, host)) return
    if (system is X509ExtendedTrustManager) system.checkServerTrusted(chain, authType, engine)
    else system.checkServerTrusted(chain, authType)
  }

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) =
    system.checkServerTrusted(chain, authType)

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?) =
    throw CertificateException("client certificates are not used")

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?) =
    throw CertificateException("client certificates are not used")

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
    throw CertificateException("client certificates are not used")

  override fun getAcceptedIssuers(): Array<X509Certificate> = system.acceptedIssuers
}

/**
 * React Native's fetch and WebSocket both get their OkHttpClient from
 * OkHttpClientProvider, so one factory covers the token request and the
 * LiveKit signaling connection.
 */
class PinningClientFactory : OkHttpClientFactory {
  override fun createNewNetworkModuleClient(): OkHttpClient {
    val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    tmf.init(null as KeyStore?)
    val system = tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
    val trust = PinningTrustManager(system)
    val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }

    val builder = OkHttpClientProvider.createClientBuilder()
    val defaultVerifier = builder.build().hostnameVerifier
    // The self-signed certificate names "ShareLite Host", not the IP: for a
    // pinned host the fingerprint (already checked in the handshake) is the identity.
    val verifier = HostnameVerifier { hostname, session ->
      val pin = PinStore.pinFor(hostname)
      if (pin == null) {
        defaultVerifier.verify(hostname, session)
      } else {
        session.peerCertificates.firstOrNull()?.let { PinStore.fingerprintOf(it) == pin } ?: false
      }
    }
    return builder.sslSocketFactory(tls.socketFactory, trust).hostnameVerifier(verifier).build()
  }
}
