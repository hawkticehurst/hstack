# Build standards

Read these shape-deciding rules before writing code so the first pass has the right design, and [preflight](../skills/preflight/SKILL.md) catches genuine blind spots instead of triggering a rewrite. Repository rules (`AGENTS.md`, linters, and type checks) always win over this file.

## Universal

- **Smallest change first:** Search for an existing helper, type, event, or component before inventing a new one. Skip speculative abstractions, pass-through wrappers, and drive-by refactors.
- **Single owner and clear boundaries:** Name one owner and lifetime for every new piece of state, and respect the repository's layering. Do not mirror state you can derive or read from its owner.
- **Explicit errors and lifecycle:** Validate before irreversible work, surface failures through the caller or normal error path (never swallow with empty catches or silent defaults), and dispose every listener, observer, timer, or subscription cleanly.
- **Real proof, intact gates:** Add a focused test that would fail on a realistic mutation, check at least one path off the happy path, and never weaken a test, lint, or compiler flag to go green. Fix workaround smells at the source instead of justifying them in comments.

## When the repository uses `effect` or `@effect/ui`

- **Read installed docs first:** Check `node_modules/@effect/ui/LLMS.md` and the installed `effect` types rather than guessing pre-1.0 APIs.
- **Keep effects and errors typed:** Use `Effect.tryPromise` for fallible async work, never swallow failures with `Effect.ignore` or silent `catch` outside real boundaries, and never call `Effect.run*` inside `update` or `view` (use `$.run(Command)` with an explicit `mode`).
- **Single-source state and safe serialization:** Never mirror live props or `Query` results in `Model`; wrap secrets in `Schema.Redacted`; clear transient in-flight flags in `restore`; key sibling and list children; gate `DevTools.layer()` on `import.meta.env.DEV`.
- **Right test tier:** Prefer pure `Story`, `Story.explore`, and `Scene` over heavy `Play` tests; wire test Layers with `Layer.provideMerge(TestHost.layer())` and `{ buildPerTest: true }`.
