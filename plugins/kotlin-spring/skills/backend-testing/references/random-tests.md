# A random test for a rule over many inputs

A rule with more kinds of input than its examples can cover, such as a calculation over a list, a parser
or a merge of two sets, gets one random test beside its examples, red first like any other. A form, a lookup, or a rule
with a handful of cases doesn't: its examples cover it.

- **It holds what must always be true**, taken from the acceptance criteria: the shares add up to the
  total. Never the rule's own steps written again, which agree with it when both are wrong.
- **It makes the ways the data may differ**, as the criteria and the domain name them: a zero, equal
  rows, one row alone, a row out of order. A case found later is added to what it makes, and as an example of its own.
- **The seed and the number of cases are fixed**, and the number is small enough for the mutation sweep, which runs the suite once a mutant:
  200 of a pure rule. It is a loop in an ordinary test, with no library, and its failure message holds the input.

```kotlin
@Test
fun `the shares of any total add up to it, each within a cent of its exact part`() {
    val random = Random(42)
    repeat(200) {
        // Given a total and one to six weights, some of them zero or equal
        val total = random.nextInt(0, 100_000)
        val weights = List(random.nextInt(1, 7)) { random.nextInt(0, 5) }.let { if (it.sum() == 0) listOf(1) else it }

        // When it is split by them
        val shares = split(total, weights)

        // Then no cent is lost or made, and no share is a cent or more off
        assertEquals(total, shares.sum(), "split($total, $weights) = $shares")
        shares.zip(weights).forEach { (share, weight) ->
            assertTrue(abs(share - total.toDouble() * weight / weights.sum()) < 1, "split($total, $weights) = $shares")
        }
    }
}
```
