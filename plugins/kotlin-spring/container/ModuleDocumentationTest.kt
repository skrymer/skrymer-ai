{{package}}import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertDoesNotThrow
import org.springframework.modulith.core.ApplicationModules
import org.springframework.modulith.docs.Documenter

/**
 * Documents the domain modules with Spring Modulith: a C4 component diagram of them all, and one
 * per module with those it depends on, in PlantUML under build/spring-modulith-docs. It verifies
 * nothing, since the architecture test enforces the rules. /core:setup writes this file when it is
 * absent, and never rewrites it.
 */
class ModuleDocumentationTest {
    private val modules = ApplicationModules.of({{app}}::class.java)

    @Test
    fun `documents the domain modules`() {
        // When the diagrams are written
        val writing = { Documenter(modules).writeModulesAsPlantUml().writeIndividualModulesAsPlantUml() }

        // Then nothing fails, which is all this test checks
        assertDoesNotThrow { writing() }
    }
}
