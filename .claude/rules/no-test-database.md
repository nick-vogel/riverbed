---
paths:
  - "src/**/*.test.{ts,tsx}"
  - "scripts/**/*.test.mjs"
---

# The unit suite has no database

**Riverbed's vitest suite runs without a database, so a test that reaches Payload drives a stand-in, says in the file what that stand-in cannot prove, and names the `scripts/gate-*.mjs` run that proves it against a real Mongo.**

The stand-in is a model of Payload, not Payload. It cannot show that a unique index exists, how a collision surfaces, that a route is mounted where the code expects, how concurrent writes behave, or how Mongo reads an operator. Write those out in a `WHAT THIS CANNOT OBSERVE.` comment beside the tests it limits, and point at the gate that covers each one. Where no gate covers it yet, say that, and name the manual step instead.

A query is read against document fixtures by an evaluator that models only the operators the query uses and throws on any other, so a widened clause fails loudly instead of admitting everything. Starting a real database inside the suite is not the fix: the gates own that, and the ones that need no browser run against a real Mongo in CI.

A review fails a change that:

- adds a test that drives a Payload stand-in with no statement of what the stand-in cannot prove;
- names no gate or manual step for the database behaviour the test leaves uncovered;
- reads a query through an evaluator that silently accepts an operator it does not model.
