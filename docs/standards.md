# Build standards

Read these shape-deciding rules before writing code so the first pass has the right design, and [preflight](../skills/preflight/SKILL.md) catches genuine blind spots instead of triggering a rewrite. Repository rules (`AGENTS.md`, linters, and type checks) always win over this file.

## Universal

- **Smallest change first:** Search for an existing helper, type, event, or component before inventing a new one. Skip speculative abstractions, pass-through wrappers, and drive-by refactors.
- **Single owner and clear boundaries:** Name one owner and lifetime for every new piece of state, and respect the repository's layering. Do not mirror state you can derive or read from its owner.
- **Explicit errors and lifecycle:** Validate before irreversible work, surface failures through the caller or normal error path (never swallow with empty catches or silent defaults), and dispose every listener, observer, timer, or subscription cleanly.
- **Real proof, intact gates:** Add a focused test that would fail on a realistic mutation, check at least one path off the happy path, and never weaken a test, lint, or compiler flag to go green. Fix workaround smells at the source instead of justifying them in comments.

## When the repository uses `effect` or `@effect/ui`

- **Read installed docs first:** Check `node_modules/@effect/ui/AGENTS.md` (and worked examples under `node_modules/@effect/ui/ai-docs/src/10_ui/`) and the installed `effect` types rather than guessing pre-1.0 APIs.
- **Follow the Effect checklist upfront:** Apply the error, purity, state-ownership, serialization, devtools, and testing rules in the [Effect reviewer brief](../skills/preflight/reviewers/effect.md) while writing code so `preflight` checks them rather than rewriting them.
