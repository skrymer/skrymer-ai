package {{package}}.localapi

import jakarta.servlet.DispatcherType
import jakarta.servlet.http.HttpServletRequest
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.security.authentication.ProviderManager
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.annotation.web.invoke
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.web.AuthenticationEntryPoint
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter
import org.springframework.security.web.authentication.AuthenticationConverter
import org.springframework.security.web.authentication.AuthenticationEntryPointFailureHandler
import org.springframework.security.web.authentication.AuthenticationFilter
import org.springframework.security.web.savedrequest.NullRequestCache
import org.springframework.security.web.session.DisableEncodeUrlFilter
import org.springframework.security.web.util.matcher.DispatcherTypeRequestMatcher

/**
 * The local API's guards (skrymer-ai ADR 0034), in the order a request meets them:
 * 1. [LocalRequestFilter]: the Host must be the backend's own and the Origin, if any, the app's.
 * 2. A bearer credential, the shell's token, the UI's or the API key, checked by [LocalCredentials].
 * 3. Every path needs one of them, health included, and the API key's own endpoints
 *    <backup>
 *    and backup and restore
 *    </backup>
 *    need the shell's: the UI's token, which the shell and the dev server's proxy add to the
 *    renderer's calls, never reaches them, nor does the API key.
 *
 * A new endpoint is protected without a line here, and its tests send their requests through
 * `localCaller()`. Never `permitAll` a path, add a CORS configuration, or widen the hosts and
 * origins: the UI reaches the API through the shell, which adds its token, and scripts bring the
 * key. There are no sessions or cookies, so no CSRF to forge.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(LocalApiProperties::class)
class LocalApiSecurity {
    @Bean
    fun localApiFilterChain(
        http: HttpSecurity,
        properties: LocalApiProperties,
        credentials: LocalCredentials,
    ): SecurityFilterChain {
        val unauthorized = AuthenticationEntryPoint { _, response, _ ->
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
            response.sendError(HttpStatus.UNAUTHORIZED.value())
        }
        val bearer = AuthenticationFilter(ProviderManager(credentials), BearerConverter).apply {
            setSuccessHandler { _, _, _ -> }
            setFailureHandler(AuthenticationEntryPointFailureHandler(unauthorized))
        }
        http {
            csrf { disable() }
            httpBasic { disable() }
            formLogin { disable() }
            logout { disable() }
            requestCache { requestCache = NullRequestCache() }
            sessionManagement { sessionCreationPolicy = SessionCreationPolicy.STATELESS }
            exceptionHandling { authenticationEntryPoint = unauthorized }
            authorizeHttpRequests {
                // The error page of a request already refused, which shows nothing it didn't.
                authorize(DispatcherTypeRequestMatcher(DispatcherType.ERROR), permitAll)
                authorize("/api/auth/**", hasAuthority(Caller.SHELL.name))
                // <backup>
                authorize("/api/backup/**", hasAuthority(Caller.SHELL.name))
                // </backup>
                authorize(anyRequest, authenticated)
            }
            addFilterBefore<DisableEncodeUrlFilter>(LocalRequestFilter(properties.allowedOrigins.toSet()))
            addFilterBefore<AnonymousAuthenticationFilter>(bearer)
        }
        return http.build()
    }

    /** The credential in `Authorization: Bearer <credential>`, or none, leaving the request anonymous. */
    private object BearerConverter : AuthenticationConverter {
        override fun convert(request: HttpServletRequest): BearerCredential? =
            request.getHeader(HttpHeaders.AUTHORIZATION)
                ?.takeIf { it.startsWith(SCHEME, ignoreCase = true) }
                ?.let { BearerCredential(it.substring(SCHEME.length).trim()) }

        private const val SCHEME = "Bearer "
    }
}
