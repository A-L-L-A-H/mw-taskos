# Wave 0 Spec: My Plan

Spec sections are keyed 1:1 by task code (`## Txx`). Each section carries the exact detail that does not belong in the strict wave JSON: evidence IDs, code to write, DO NOT rules, binary acceptance criteria, and a runnable verify command.

## T01

- Owner file(s): `src/example.ts`
- Depends on: none
- Evidence: `EV-001` from `.plan/my-plan/evidence/evidence-ledger.json`
- Mainstream pattern avoided: a broad utility function that mixes validation and side effects.
- Deliberate departure: one pure function with one return path, verified by a direct unit test.
- Exact spec:

  ```ts
  export function example(): string {
    return "replace me";
  }
  ```

- DO NOT:
  - Touch files outside `owner_files`.
  - Add a dependency to make a trivial task pass.
  - Use a vague adjective as an acceptance criterion.

- Acceptance criteria:
  - `example()` returns the exact string `replace me`.
  - `bun --filter @moonwitness/plan-taskos typecheck` exits 0.

- Verify:

  ```bash
  bun --filter @moonwitness/plan-taskos typecheck
  ```
