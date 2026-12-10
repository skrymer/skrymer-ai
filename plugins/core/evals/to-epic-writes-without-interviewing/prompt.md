---
tags: [behaviour, to-epic]
runs: 3
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/core:to-epic Here's what we settled on. Initech customers get a monthly Statement by email on the 1st: each Invoice issued last month with its amount and whether it's paid, payments received, and the balance carried forward. Customers can opt out in their account settings, and finance can resend one customer's Statement from the admin page. The seams are agreed: the Statement builder is tested through its one public function from a customer and a month, and sending through the mailer's existing fake. PDF attachments are out of scope for now. Write the epic and publish it; I've no more to add.
