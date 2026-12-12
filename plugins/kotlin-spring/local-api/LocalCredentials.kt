package {{package}}.localapi

import java.security.MessageDigest
import org.springframework.security.authentication.AuthenticationProvider
import org.springframework.security.authentication.BadCredentialsException
import org.springframework.security.core.Authentication
import org.springframework.stereotype.Component

/**
 * Checks a bearer credential: the shell's own token, the UI's, else the API key. Every comparison
 * takes the same time however much of the credential matches (`MessageDigest.isEqual`), so its
 * bytes can't be guessed one at a time. Being an AuthenticationProvider bean, it also keeps Spring
 * Boot from adding its default user with a generated password.
 */
@Component
class LocalCredentials(properties: LocalApiProperties, private val keys: ApiKeys) : AuthenticationProvider {
    private val shellToken = properties.shellToken.bytesOrNull()
    private val uiToken = properties.uiToken.bytesOrNull()

    override fun authenticate(authentication: Authentication): Authentication {
        val presented = (authentication as BearerCredential).value.toByteArray()
        return when {
            same(presented, shellToken) -> AuthenticatedCaller(Caller.SHELL)
            same(presented, uiToken) -> AuthenticatedCaller(Caller.UI)
            keys.matches(presented) -> AuthenticatedCaller(Caller.API_KEY)
            else -> throw BadCredentialsException("Neither the shell's token, the UI's nor the API key")
        }
    }

    private fun same(presented: ByteArray, token: ByteArray?) = token != null && MessageDigest.isEqual(presented, token)

    private fun String.bytesOrNull() = takeIf { it.isNotBlank() }?.toByteArray()

    override fun supports(authentication: Class<*>) = BearerCredential::class.java.isAssignableFrom(authentication)
}
