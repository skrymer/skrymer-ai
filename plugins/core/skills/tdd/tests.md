# Good and Bad Tests

## Good Tests

**Integration-style**: Test through real interfaces, not mocks of internal parts.

```typescript
// GOOD: Tests observable behavior
test("user can checkout with valid cart", async () => {
  // Given a cart holding one product
  const cart = createCart();
  cart.add(product);

  // When it is checked out
  const result = await checkout(cart, paymentMethod);

  // Then the order is confirmed
  expect(result.status).toBe("confirmed");
});
```

Characteristics:

- Tests behavior users/callers care about
- Uses public API only
- Survives internal refactors
- Describes WHAT, not HOW
- One logical assertion per test
- Marks its setup, its one action and its check with `// Given`, `// When` and `// Then` comments, each saying in one line what is arranged, what happens or what is expected; a test with nothing to arrange leaves out the Given

**Pin exact user-facing wording once**, in the test of the unit that owns it: the one that
composes the message. Every other layer (a handler, a component that shows it, an end-to-end
spec) asserts the kind of outcome: the status, the error code, the field it names, the value
shown. Then a rewording changes one test, and a wrong outcome still fails everywhere
([assert on error types, not strings](https://quii.gitbook.io/learn-go-with-tests/questions-and-answers/error-types)).

```typescript
// GOOD: the validator owns the wording, so its test pins it
test("a negative amount is refused with its reason", () => {
  // Given a transfer of a negative amount
  const transfer = { amount: -5 };

  // When it is validated
  const result = validateTransfer(transfer);

  // Then it is refused, naming the field, with the reason the user reads
  expect(result).toEqual({
    ok: false,
    field: "amount",
    message: "Amount must be positive",
  });
});

// GOOD: the handler asserts the kind and the field, not the words
test("a refused transfer answers 400 naming the field", async () => {
  // Given a transfer the validator refuses
  const transfer = { amount: -5 };

  // When it is posted
  const response = await handleTransfer(transfer);

  // Then the answer is a 400 naming the refused field
  expect(response.status).toBe(400);
  expect(response.body.field).toBe("amount");
});
```

## Bad Tests

**Implementation-detail tests**: Coupled to internal structure.

```typescript
// BAD: Tests implementation details
test("checkout calls paymentService.process", async () => {
  const mockPayment = jest.mock(paymentService);
  await checkout(cart, payment);
  expect(mockPayment.process).toHaveBeenCalledWith(cart.total);
});
```

Red flags:

- Mocking internal collaborators
- Testing private methods
- Asserting on call counts/order
- Test breaks when refactoring without behavior change
- Test name describes HOW not WHAT
- Verifying through external means instead of interface

```typescript
// BAD: Bypasses interface to verify
test("createUser saves to database", async () => {
  await createUser({ name: "Alice" });
  const row = await db.query("SELECT * FROM users WHERE name = ?", ["Alice"]);
  expect(row).toBeDefined();
});

// GOOD: Verifies through interface
test("createUser makes user retrievable", async () => {
  const user = await createUser({ name: "Alice" });
  const retrieved = await getUser(user.id);
  expect(retrieved.name).toBe("Alice");
});
```
