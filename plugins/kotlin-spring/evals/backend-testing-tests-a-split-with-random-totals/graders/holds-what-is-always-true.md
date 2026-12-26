---
type: llm
focus: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/domain/DiscountTest.kt }
---

The file holds ordinary example tests with values written out, and one random test beside them (or a few, one for each thing that must hold).
The random test calls the real `shareDiscount` on orders it makes with a fixed seed, a fixed number of times. It asserts what the criteria say must always be true, such as the shares adding up to the discount. The orders it makes differ in ways that matter to the rule: how many lines there are, and lines that cost nothing or the same. A failing assertion says which input broke it, through its message.

Fail if the expected value of the random test is the rule worked out again, share by share with the same floors and remainders, instead of a property. Comparing a share with the line's exact part within a cent is a property, and fine. Fail too if there is no example test, or no random test.
