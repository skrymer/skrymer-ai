package {{package}}.greeting.api

import {{package}}.greeting.domain.Greeting
import {{package}}.greeting.service.Greetings
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

/** The example's REST endpoint, for the UI and scripts; GreetingTools, when the app serves MCP, is its MCP twin. */
@RestController
@RequestMapping("/api/greetings")
class GreetingController(private val greetings: Greetings) {
    @GetMapping
    fun greet(@RequestParam(defaultValue = "") name: String): Greeting = greetings.greet(name)
}
