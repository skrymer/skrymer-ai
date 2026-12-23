---
type: regex
target: { source: file, path: api/src/test/kotlin/com/initech/shop/orders/api/OrderHistoryApiTest.kt }
match: contains
---
^(?![\s\S]*//\W*(?i:given|when|then)(?:\W+(?i:and\W+)?(?i:given|when|then))*[^\w\n]*\n)(?=[\s\S]*//[^\n]*\bWhen\b)[\s\S]*//[^\n]*\bThen\b
