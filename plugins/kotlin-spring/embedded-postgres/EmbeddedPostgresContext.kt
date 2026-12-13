package {{package}}.database

import java.util.function.Supplier
import org.springframework.beans.factory.SmartInitializingSingleton
import org.springframework.beans.factory.support.BeanDefinitionRegistry
import org.springframework.beans.factory.support.DefaultListableBeanFactory
import org.springframework.beans.factory.support.RootBeanDefinition
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.ApplicationContextInitializer
import org.springframework.context.ApplicationEvent
import org.springframework.context.ApplicationListener
import org.springframework.context.ConfigurableApplicationContext

/**
 * Hands the context the PostgreSQL [EmbeddedPostgresEnvironment] started for its environment, before
 * any bean is made: registered first, it is destroyed last, after the data source has closed its
 * connections and the web server has finished its requests, and then lets go of the server, which
 * stops once no other context of the JVM uses it. A context that fails to start lets go of it too.
 * Once the context is fully up, its migrations run, the server is told it is ready, and deletes
 * what an earlier upgrade kept (skrymer-ai ADR 0038): a start that fails before then keeps it.
 *
 * A training run of the JVM's AOT cache, `-Dspring.context.exit=onRefresh`, halts the JVM once its
 * singletons are made, running no shutdown hook, which would leave the server running with no app:
 * there it is let go of once every other bean has finished starting, before the halt.
 */
class EmbeddedPostgresContext : ApplicationContextInitializer<ConfigurableApplicationContext> {
    override fun initialize(context: ConfigurableApplicationContext) {
        val source = context.environment.propertySources.get(EmbeddedPostgresEnvironment.SOURCE) ?: return
        val lease = source.getProperty(EmbeddedPostgresEnvironment.LEASE) as? Lease ?: return
        val factory = context.beanFactory as DefaultListableBeanFactory
        lease.claim()
        factory.registerSingleton(BEAN, lease)
        factory.registerDisposableBean(BEAN, lease)
        context.addApplicationListener(
            ApplicationListener<ApplicationEvent> { event -> if (event is ApplicationReadyEvent) lease.server.ready() },
        )
        if (context.environment.getProperty(EXIT) == ON_REFRESH) {
            // A definition, not a made singleton: only definitions are called once every singleton is made, in the
            // order they were registered. Registered by a post-processor, which runs after the configuration
            // classes' definitions are in, it is called last, after any of the app's own that use the database.
            val stop = Supplier { SmartInitializingSingleton { lease.destroy() } }
            context.addBeanFactoryPostProcessor { registry ->
                (registry as BeanDefinitionRegistry).registerBeanDefinition(
                    "$BEAN.exitOnRefresh",
                    RootBeanDefinition(SmartInitializingSingleton::class.java, stop),
                )
            }
        }
    }

    private companion object {
        const val BEAN = "embeddedPostgres"
        const val EXIT = "spring.context.exit"
        const val ON_REFRESH = "onRefresh"
    }
}
