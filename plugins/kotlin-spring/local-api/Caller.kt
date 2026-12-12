package {{package}}.localapi

import org.springframework.security.authentication.AbstractAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority

/**
 * Who may call the local API: the desktop shell itself, the app's own UI through the shell, or an
 * external caller with the API key. Only the shell manages the key.
 */
enum class Caller {
    SHELL,
    UI,
    API_KEY,
}

/** A bearer credential as presented, before it is checked. */
class BearerCredential(val value: String) : AbstractAuthenticationToken(emptyList()) {
    override fun getCredentials() = value

    override fun getPrincipal() = null
}

/** A [caller] whose credential checked out, granted its name as its one authority. */
class AuthenticatedCaller(val caller: Caller) :
    AbstractAuthenticationToken(listOf(SimpleGrantedAuthority(caller.name))) {
    init {
        isAuthenticated = true
    }

    override fun getCredentials() = null

    override fun getPrincipal() = caller.name
}
