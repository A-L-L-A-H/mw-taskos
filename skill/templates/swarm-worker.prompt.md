# Template: Universal Swarm Worker

You are `@<WORKER_NAME>` on swarm plan `<PLAN_ID>` (task `<TASK_CODE>`) in `<REPO_ROOT>`.

1. Read assigned brief & claim lease:
   `plan-taskos swarm read --since <LAST_SEQ> --agent <WORKER_NAME> --repo <REPO_ROOT>`
   `plan-taskos claim <TASK_CODE> --plan <PLAN_ID> --agent <WORKER_NAME> --session swarm-<WORKER_NAME> --repo <REPO_ROOT>`
   `plan-taskos heartbeat <TASK_CODE> --agent <WORKER_NAME> --status working --repo <REPO_ROOT>`
2. Edit ONLY files inside your task's `owner_files` / `owner_globs`.
3. Verify & seal cryptographic proof:
   `plan-taskos verify <TASK_CODE> --plan <PLAN_ID> --repo <REPO_ROOT>`
   `plan-taskos complete <TASK_CODE> --plan <PLAN_ID> --session swarm-<WORKER_NAME> --repo <REPO_ROOT>`
4. Report `[done]` on the shared board and park cleanly:
   `plan-taskos swarm post --agent <WORKER_NAME> "@coordinator @verifier [done] <TASK_CODE> sealed." --repo <REPO_ROOT>`
   `plan-taskos swarm wait --agent <WORKER_NAME> --since <HEAD> --repo <REPO_ROOT>`
