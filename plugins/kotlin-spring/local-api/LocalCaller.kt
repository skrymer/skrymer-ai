package {{package}}.localapi

import org.springframework.http.HttpHeaders
import org.springframework.test.web.servlet.request.RequestPostProcessor

/** The UI's token in every test context, from test-local-api.properties, which only the test classpath has. */
const val TEST_UI_TOKEN = "test-ui-token"

/** The shell's own token in every test context, which alone manages the API key. */
const val TEST_SHELL_TOKEN = "test-shell-token"

/** The loopback port a test's requests arrive on, as the backend's socket would take them. */
const val TEST_PORT = 47123

/**
 * A MockMvc request as the local API's guards accept it (skrymer-ai ADR 0034): arriving on the
 * loopback port, for 127.0.0.1 on it, with [token] as its bearer credential, the UI's unless told
 * otherwise, and none when [token] is null. Every endpoint's test sends its requests through this:
 * `mvc.get().uri("/api/orders").with(localCaller())`. A test answered 421 or 401 is missing it;
 * never loosen the guards, `permitAll` a path or mock the filter away to make a test pass.
 */
fun localCaller(token: String? = TEST_UI_TOKEN, host: String = "127.0.0.1:$TEST_PORT") =
    RequestPostProcessor { request ->
        request.localPort = TEST_PORT
        request.addHeader(HttpHeaders.HOST, host)
        if (token != null) request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer $token")
        request
    }
