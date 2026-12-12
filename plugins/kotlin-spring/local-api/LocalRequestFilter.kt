package {{package}}.localapi

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.web.filter.OncePerRequestFilter

/**
 * Refuses, before anything else runs, a request not addressed to the backend itself or sent from a
 * page other than the app's (skrymer-ai ADR 0034):
 * - its Host must be 127.0.0.1 or localhost on the port the request arrived on, else it is answered
 *   421 Misdirected Request (RFC 9110, section 7.4). A page whose own name was rebound to the loopback
 *   address sends its own name, so this is the guard against DNS rebinding;
 * - its Origin, when it has one, must be one of [allowedOrigins], else it is answered 403, as the MCP
 *   specification requires of a local server. A script sends none, and is judged by its key alone.
 *
 * Never widen either: a new client authenticates, it doesn't need another host or origin.
 */
class LocalRequestFilter(private val allowedOrigins: Set<String>) : OncePerRequestFilter() {
    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val origin = request.getHeader(HttpHeaders.ORIGIN)
        when {
            !ownHost(request) -> refuse(response, HttpStatus.MISDIRECTED_REQUEST, FOREIGN_HOST)
            origin != null && origin !in allowedOrigins -> refuse(response, HttpStatus.FORBIDDEN, FOREIGN_ORIGIN)
            else -> chain.doFilter(request, response)
        }
    }

    /** Whether the Host is the loopback address or localhost, on the port the connection came in on. */
    private fun ownHost(request: HttpServletRequest): Boolean {
        val host = request.getHeader(HttpHeaders.HOST)?.lowercase() ?: return false
        return host in LOOPBACK_NAMES.map { "$it:${request.localPort}" }
    }

    private fun refuse(response: HttpServletResponse, status: HttpStatus, why: String) {
        response.status = status.value()
        response.contentType = "text/plain;charset=UTF-8"
        response.writer.write(why)
    }

    private companion object {
        val LOOPBACK_NAMES = listOf("127.0.0.1", "localhost")
        const val FOREIGN_HOST = "This server answers only for 127.0.0.1 and localhost."
        const val FOREIGN_ORIGIN = "Requests from this origin are refused."
    }
}
