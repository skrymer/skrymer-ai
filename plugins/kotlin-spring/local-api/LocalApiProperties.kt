package {{package}}.localapi

import org.springframework.boot.context.properties.ConfigurationProperties

/**
 * The local API's settings (skrymer-ai ADR 0034): [uiToken], the per-launch token the desktop shell
 * adds to the renderer's calls; [shellToken], the one it keeps for its own, which alone manages the
 * API key; and [allowedOrigins], the only origins a request may come from when it names one. The
 * shell passes both tokens in environment variables, APP_LOCALAPI_UITOKEN and
 * APP_LOCALAPI_SHELLTOKEN, never on the command line, where `ps` shows them; environment variables
 * outrank every properties file, so no profile can replace them. A blank token accepts no caller.
 */
@ConfigurationProperties("app.local-api")
data class LocalApiProperties(
    val uiToken: String = "",
    val shellToken: String = "",
    val allowedOrigins: List<String> = listOf("app://app"),
)
