---
name: flow
description: "Single entrypoint for hstack. Invoke when you want hstack to read your prompt, inspect the repository state, pick the right chain of hstack skills for the job, and run them in order. Manual only."
argument-hint: "<what you want to design, debug, build, review, or ship>"
user-invocable: true
disable-model-invocation: true
---

# Flow

Route any request to the smallest chain of hstack skills that fits the prompt and repository state, then execute that chain in order. This skill is manual-only: Run it when the user invokes it.

Follow each chosen skill by reading its `SKILL.md` through its relative link ([running another hstack skill](../../docs/harnesses.md#running-another-hstack-skill)).

## 1. Read the room

Inspect only what you need to pick the right path:

1. Read the user's prompt carefully: What outcome did they ask for, and did they explicitly ask for external or irreversible actions (push, open/update PR, rebase, post reviews, prune tests, edit skill repos)?
2. Run `git status --short` and `git branch --show-current`.
3. If the prompt mentions a PR or you are on a feature branch, check whether an open PR exists (`gh pr view --json number,url,state,baseRefName`, ignoring errors if `gh` is unavailable or no PR exists) and check whether a fresh preflight record already exists (`node <skill-dir>/../preflight/scripts/preflight-state.mjs check`, where `<skill-dir>` is this skill's directory).

## 2. Pick the smallest skill chain

Choose the narrowest path that fits. Skip design and exploration skills when the goal is already clear.

| Prompt and state | Chain |
|---|---|
| Unclear product or UX problem, or a pile of notes/issues/research | [distill](../distill/SKILL.md) -> [shape](../shape/SKILL.md) |
| Clear feature, but open architecture, state-ownership, or edge-case tradeoffs | [grilling](../grilling/SKILL.md) -> build with [build standards](../../docs/standards.md) -> [preflight](../preflight/SKILL.md) |
| Well-defined feature or change (interactive) | Build with [build standards](../../docs/standards.md) -> [preflight](../preflight/SKILL.md) (`quick` for tiny fixes; `deep` for concurrency, security, persisted data, or migrations) |
| Explicit request to build and ship unattended ("ship it", "take this to a green PR") | [ship](../ship/SKILL.md) |
| Bug, failing test, crash, flake, or performance regression | [diagnose](../diagnose/SKILL.md) -> [preflight](../preflight/SKILL.md) `quick` (if behavior code changed) |
| Shared code, schema, or migration risk ("what could this break?", "find other instances") | [blast-radius](../blast-radius/SKILL.md) (standalone, or right before building) |
| Cut bloat on the current branch | [trim](../trim/SKILL.md) |
| Review the current branch locally | [preflight](../preflight/SKILL.md) (`quick`, standard, `deep`, or `report`) |
| Review someone else's PR (PR URL/number on another branch) | [review-pr](../review-pr/SKILL.md) |
| Open or update a PR for the current branch | [visual-pr](../visual-pr/SKILL.md) |
| Drive an open PR to ready-to-merge (CI, review threads, rebases) | [babysit](../babysit/SKILL.md) (or [modernize](../modernize/SKILL.md) if stale/outdated) |
| Visual Before/After comparison image | [comparison-screenshot](../comparison-screenshot/SKILL.md) |
| Sweep existing tests for low-value tests | [test-audit](../test-audit/SKILL.md) |
| Pause or move work to another session/harness | [handoff](../handoff/SKILL.md) |
| Turn session corrections or past PRs into skill/repo improvements | [reflect](../reflect/SKILL.md) |
| Triage assigned issues across repositories | [work-dispatcher](../work-dispatcher/SKILL.md) |
| Summarize completed PRs for a day | [end-of-day](../end-of-day/SKILL.md) |
| Restate the last answer in plain words | [plain](../plain/SKILL.md) |
| No chain fits (question, explanation, or small lookup) | Answer or do the task directly without forcing a skill |

Add [comparison-screenshot](../comparison-screenshot/SKILL.md) before [visual-pr](../visual-pr/SKILL.md) when the change alters visible UI.

If the prompt is genuinely ambiguous between two very different chains (for example, exploring product directions with `distill`/`shape` versus coding directly, or interactive build versus unattended `ship`), ask one short question ([asking the user](../../docs/harnesses.md#asking-the-user)) with your recommended chain first.

## 3. Respect side-effect boundaries

Invoking `flow` grants routing, not automatic permission for external or hard-to-undo actions:

- Never push, rebase or force-push, open or comment on PRs, create worktrees or sessions, delete tests, or edit skill/instruction repositories ([ship](../ship/SKILL.md), [visual-pr](../visual-pr/SKILL.md), [babysit](../babysit/SKILL.md), [modernize](../modernize/SKILL.md), [test-audit](../test-audit/SKILL.md), [work-dispatcher](../work-dispatcher/SKILL.md), [reflect](../reflect/SKILL.md)) unless the user's prompt explicitly asks for that outcome.
- When an interactive build-and-review chain finishes with `preflight: Ready for PR`, leave changes in the working tree and offer `visual-pr` as the next step.
- Never merge a PR or push directly to the default branch.

## 4. Announce and run

Start with one line naming the chosen chain and why so the user can see what is running:

```
Flow: <skill-1> -> <skill-2> (<one-sentence reason>)
```

Then execute each step in order, following each skill's full instructions and stopping if a gate fails or needs a user decision. If a step changes what comes next (for example `diagnose` reveals a design rethink, or `preflight` returns `Fix before PR`), stop or adapt and say why.
