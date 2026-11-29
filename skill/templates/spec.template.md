# Wave <W> Spec: <Wave Title>

Spec sections are keyed 1:1 by task `code` (`## <CODE>`). Keep JSON waves compact while recording full engineering contracts, edge cases, invariants, and verification commands here.

## T01 - <Concise Imperative Task Title>

- **Capability Tier:** `fast` | **Risk:** `R1`
- **Owner Files:** `src/parser.ts`, `tests/parser.test.ts`
- **Owner Globs:** _(none)_
- **Depends On:** _(none)_
- **Evidence:** `EV-001`

### Public Contract & Changes Required
Describe exact function signatures, JSON shapes, database migrations, or CLI flags added/modified.

### Edge Cases & Error Handling
- Empty / malformed inputs must fail closed with explicit error codes (`INVALID_*`).
- Concurrent multi-agent updates must use atomic transactions or locks.

### Invariants & DO NOT
- `INV-01`: Parser never throws unhandled exceptions or mutates files outside `owner_files`.
- DO NOT edit unrelated modules, bypass typecheck/lint gates, or introduce runtime mocks in production paths.

### Binary Acceptance Criteria
- [ ] `parser.ts` rejects empty strings with `INVALID_INPUT` without crashing.
- [ ] `bun test tests/parser.test.ts` exits `0`.

### Verify & Commit
```bash
bun test tests/parser.test.ts
```
`chore(t01): Implement deterministic parser and unit test coverage`
