package {{package}}.localapi

import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/**
 * The API key, as the desktop shell's Settings ▸ API key… window manages it. Only the shell's own
 * token reaches these (LocalApiSecurity), never the UI's that the renderer's calls carry, so the key
 * is shown in the shell's own window alone, once.
 */
@RestController
@RequestMapping("/api/auth/api-key")
class ApiKeyController(private val keys: ApiKeys) {
    @GetMapping
    fun status(): ApiKeyStatus = keys.status()

    @PostMapping
    fun generate(): NewApiKey = keys.generate()
}
