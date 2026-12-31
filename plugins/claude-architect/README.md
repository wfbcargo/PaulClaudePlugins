# ClaudeArchitect

A multi-agent orchestration framework for [Claude Code](https://claude.com/claude-code).

It treats a coding session like a small engineering org. One long-horizon
**orchestrator** classifies the work, decomposes it into epics / specs /
implementations, isolates concurrent work in **git worktrees**, and drives a
**review + spec-audit + architecture-audit + merge** pipeline before every
squash-merge. Nothing important stays implicit in conversation: it becomes an
artifact (a branch name, a spec file, a work-log entry) that an isolated agent
can pick up cold.

The framework can nest — an orchestrator can spawn another — but it **defaults to
flat**. Managers that write no code are the most expensive thing a run can buy,
so a child orchestrator has to earn itself, and most runs are one orchestrator
plus leaves.

## What's in the box

**Ten role-pinned subagents** (`agents/`), auto-discovered by Claude Code once
installed:

| Agent | Role |
|-------|------|
| `orchestrator` | Team manager, optionally recursive. The only agent with the spawn tool (`Task`/`Agent`) — that grant *is* the orchestrator/leaf boundary. |
| `implementation` | Leaf coding agent for one implementation phase. |
| `fix` | Applies a grouped set of review findings, in the top-level worktree. |
| `review` | Read-only code-quality reviewer; emits structured JSON findings. Spawned **once per dimension** — `correctness` always, plus `concurrency` / `security` / `performance` when the diff triggers them. |
| `spec-audit` | Read-only: does the change match the spec's *intent*? |
| `architecture-audit` | Read-only drift gate: does the change still *fit*, and is the wiki still true? |
| `test-audit` | Read-only: do the tests *constrain* the behaviour, or do they merely pass? Vacuous assertions and uncovered acceptance criteria. |
| `merge` | Resolves PR conflicts preserving both sides' intent (real merge commits). |
| `state-doctor` | Read-only reconciliation: detects git / wiki / worktree drift. |

**The entry point** — [`/architect`](./skills/architect/SKILL.md). Classification
is step one of every run, and prose in a doc doesn't reliably trigger it: this
skill does. It fires automatically on a substantive change request (or on demand
via `/architect`), loads the methodology from the plugin itself, runs a preflight
for drift and interrupted units, classifies against the taxonomy, and routes.
Tier comes from *kind*; the machinery comes from *footprint*, so a two-intent
change to three files does not buy an epic's worth of process. Anything that
will spawn agents or create worktrees prints a four-line plan preview
(decomposition, agent count, worktree count, review passes) before spending, and
stops to ask if the plan exceeds 8 agents or 3 worktrees. A single implementation
gets an `AskUserQuestion` offering inline / worktree-only / full orchestration. A
trivial task is just done, with the classification stated in one line.

**The methodology that ties them together** — [`ORCHESTRATION.md`](./ORCHESTRATION.md).
Work taxonomy, footprint sizing, branch and worktree policy, the mandatory spawn
template, the review boundaries, the three memory types, and the receipt and
continue-file contracts that keep orchestrator context bounded. The `/architect`
skill reads it in the session root, which is the only context that uses it.
**Do not put it in your `CLAUDE.md`** — that file is injected into every
sub-agent, which multiplies an 8k-token document by the whole run's agent count
for agents whose protocol is already in their own `agents/*.md`.

**At-a-moment procedures** — [`docs/procedures/`](./docs/procedures/): the review
loop, child-orchestrator spawns, state reconciliation, parallel sessions, the
container model, remote (cloud) execution, and headless operation. Each is read
when its trigger fires and not before; the triggers stay resident in
`ORCHESTRATION.md`.

**A second skill for the hardest artifact** — [`/seam`](./skills/seam/SKILL.md).
When two agents must meet at an interface, neither can see the other, so the
contract has to exist before either spawns. This is the orchestrator's procedure
for designing one that survives (narrow, data not objects, no borrowed types,
explicit failure) and for changing one mid-flight without leaving a sibling
building against stale text. Repeat churn on one seam is the best evidence you
get that two containers want merging.

**An optional architecture contract** — [`.wiki/containers.yaml`](./wiki-template/containers.yaml).
Declare the project's **layers** (`user` → `orchestration` → `engine`, direction
downward, no skipping) and its **containers** — folders owning one capability
each, with declared edges and a single public entry file. The map is a *dispatch
primitive*: `container → path` is the file partition parallel leaves need, so two
leaves in unconnected containers cannot collide by construction, and each spawn
can be tuned to its container (`agent:` model / effort). Only an orchestrator may
create a cross-container edge, and a seam between two containers is written into
the spec *before* either leaf spawns — otherwise one agent invents a signature
while its sibling guesses at it.

Boundary violations are caught by a **linter, not a model**: `containers.mjs emit`
generates config for `dependency-cruiser` (TS/JS) or `import-linter` (Python) and
`check` runs it. `import type` counts as an edge, so a type leaking across a
layer is caught too. Nothing here is hand-rolled import resolution — that is
where a bespoke checker dies. Placement (*which* container new code belongs in)
stays a model decision, because that is the half a linter genuinely cannot do.
See [`docs/procedures/containers.md`](./docs/procedures/containers.md). Projects
without a `containers.yaml` behave exactly as before.

**Mechanical git recipes** — [`scripts/`](./scripts/): `new-worktree.sh`,
`squash-up.sh`, and `worktree-setup.sh`. Prose the orchestrator has to
reconstruct is both expensive and error-prone, so the branch/worktree/squash
sequences are scripts it invokes. `worktree-setup.sh` runs automatically on every
new worktree to link dependency trees and copy env files — without it a fresh
checkout has no `node_modules`, and every leaf either re-installs or fails its
tests for a reason unrelated to its work. Override it per project with
`.claude/worktree-setup.sh`. `remote-preflight.sh`, `remote-dispatch.sh`, and
`remote-collect.sh` do the equivalent for a leaf dispatched to a cloud VM
instead of a local worktree — see [`docs/procedures/remote-execution.md`](./docs/procedures/remote-execution.md).

**The wiki as a graph** — [`scripts/wiki-graph.mjs`](./scripts/wiki-graph.mjs) reads a `.wiki/`
into nodes (specs, decisions, rules, containers, layers, glossary terms, gotchas,
page sections) and edges (`builds_on`, `amends`, `supersedes`, `extends`, a rule's
`source`, `consumes`, `state_in` for a container in a spec's State table, `code_in`
for a path under a container, `uses_term`, and plain `mentions`). An ID the wiki
cites with no file of its own becomes a ghost node. No dependencies.

- `--index` writes `.wiki/graph.json`: no page text, sorted, one node or edge per
  line, so `grep spec:1db403e5 .wiki/graph.json` returns the spec and every link it
  has, with the file and line to read next. `--check` exits 1 when the index no
  longer matches the wiki. `--node <id> [--hops N]` prints a node's links.
- With no flag it writes one self-contained page (`.wiki-graph.html` beside the
  wiki; `--open` opens it): a force graph to walk. Click a node to read it, follow
  its links from the panel (the walk is kept as a trail you can step back along),
  shift-click a second node for the shortest path between them, filter by kind or
  by how things relate.

```bash
node scripts/wiki-graph.mjs --open                # nearest .wiki/ at or above here
node scripts/wiki-graph.mjs path/to/.wiki --index
```

**Supporting docs**: [`docs/model-routing.md`](./docs/model-routing.md) (tiering,
fallback, and how to remap models to what you have), a `.wiki/` starter
skeleton in [`wiki-template/`](./wiki-template/), and remote (cloud) execution
templates in [`templates/`](./templates/).

**Illustrated overview**: [`docs/framework.html`](./docs/framework.html) — a
single self-contained page covering the run shape, the six process stages, all
ten agent roles with their tiers and tool grants, the review boundaries, and
the tuning knobs. Open it in a browser; it's the fastest way to hand someone the
whole model at once.

## Core ideas

- **Model and effort are two dials on two axes, and both follow role, not depth.**
  *Model* follows whether a mistake is **silent**: orchestration and architecture
  drift are unbounded, and a mangled merge or a missed bug slips through a gate
  unnoticed — those stay top-tier. *Effort* follows how much the agent has to
  derive for itself: an orchestrator invents a decomposition from a mandate
  (`high`); a leaf is handed CONTEXT, SCOPE, ACTIVE RULES and a work log
  (`medium`). Leaves run at medium *deliberately* — lower effort scopes work to
  what was asked, which is the same discipline `## YOUR SCOPE` exists to enforce.
  Have only one model? Point every agent at it and keep the effort split; it
  applies to the highest-volume role, so most of the saving survives.
- **Worktrees buy concurrency, and nothing else — so only concurrent work gets
  one.** A worktree is a fresh checkout with no dependencies and no build cache;
  the create/setup/remove cycle is the largest wall-clock cost in a run. Top-level
  units and parallel siblings get worktrees. Sequential phases and `fix` agents
  commit in place. Worktrees always land flat in the main repo's `.worktrees/` —
  never nested inside each other, which would put a checkout inside a checkout
  and, on Windows, run the combined paths into the 260-char limit. Branch names
  stay `--`-separated by tier (`…--spec/<id>_name--impl/<id>_phase`), so the
  branch name *is* the documentation of where the work sits.
- **Three kinds of memory, chosen by lifecycle — not by topic.** `.wiki/` is
  durable, human-readable, committed project memory. `.work-log/agents/` is
  per-worktree scratch a child writes for its parent, stripped before the PR.
  `.work-log/continue/` is resume state an agent writes for *its own successor*,
  keyed to the unit rather than the agent. Single-writer-per-file means no locks.
- **Context is a budgeted resource, not a virtue.** A child's final message is
  copied verbatim into its parent, so children return a ~15-line *receipt*
  pointing at their work-log rather than narrating it back — and the parent skips
  opening the file entirely when the receipt says there's nothing the diff hides.
  Orchestrators never take output they can't bound (no full test suites or squash
  diffs in the manager's context). Since no agent can measure its own remaining
  context and no parent can observe a running child's, exhaustion is never
  detected: continue files are refreshed at every structural boundary, so a
  compaction or crash lands somewhere already recoverable.
- **Mandate-based escalation.** Every spawn carries a written mandate: what it may
  decide, what it must escalate. Requests bubble to the nearest ancestor whose
  mandate covers them; only the session root ever surfaces to the user.
- **Resident vs. on-demand, split by trigger.** Always-on discipline stays in
  `ORCHESTRATION.md`; procedures move to `docs/procedures/` and are read when
  their trigger fires. The trigger is always the resident half — guidance you
  have to fetch gets followed less reliably than guidance that is simply there,
  so only things needed at a *recognizable moment* get demoted. Spawn-prompt
  field order is invariant-first for the same reason it matters: prompt caching
  works on prefixes, so the bytes shared across sibling spawns go at the front.

## Install

```
/plugin marketplace add wfbcargo/PaulClaudePlugins
/plugin install claude-architect@paul-claude-plugins
```

Then just describe what you want built — `/architect` triggers on its own and
walks the rest, including offering to seed `.wiki/` from `wiki-template/`.

Two things worth doing once, per project:

- **Add `.claude/worktree-setup.sh`** if your project needs more than linked
  dependencies to run its tests in a fresh checkout — a codegen step, a database
  template, a build. It receives `<main-repo-root> <new-worktree-dir>` and
  replaces the built-in defaults.
- **Tune the model IDs and `effort:` levels** in `agents/*.md` to your access —
  see `docs/model-routing.md`.

Do **not** put `ORCHESTRATION.md` in your `CLAUDE.md`. It is read by the session
root, which is the only context that classifies work or decides delegation; every
sub-agent's protocol already lives in its own `agents/*.md`, where it caches.

### If runs feel slow or expensive

Look at wall-clock and token cost separately — they have different causes.
Slowness is usually worktrees (a fresh checkout per unit) and the serial review
loop; cost is usually agent count. In order: check that
`.worktrees/` is flat and not nested, that sequential phases aren't getting their
own worktrees, that `ORCHESTRATION.md` isn't in `CLAUDE.md`, and that child
orchestrators are rare. Then lower `MAX_REVIEW_ITERATIONS` and
`MAX_CONCURRENT_AGENTS`. Model choice is the last dial, not the first.

## Status

`0.10.1`. Extracted from a real project's `.claude/` setup. The agents and the
protocol are what the author actually runs; the model tiers are pinned to the
*design* (silent-failure roles on the top tier, everything else bounded) and are
meant to be remapped to whatever models you have.

### What changed in 0.10.1

- **Closing a spec checks its epic.** A spec's close-out now finds the epic
  that lists it. If specs remain, the epic's status line is brought up to date;
  if every spec is implemented or abandoned, the orchestrator checks what the
  epic itself owes (decisions, threat rows, a cross-spec proof), and asks the
  user whether to close it. The state-doctor reports an epic left open after
  its last spec.

### What changed in 0.10.0

- **The wiki as a graph.** `scripts/wiki-graph.mjs` turns a `.wiki/` into a
  graph of its specs, decisions, rules, containers, terms and gotchas: an index
  (`.wiki/graph.json`, with a `--check` for staleness) that an agent can grep
  instead of opening every document, and a page people can walk.
- **The index is kept current.** `graph.json` is the wiki's one generated file.
  The orchestrator looks a unit's IDs up in it to pick what to cite, and
  `squash-up.sh` regenerates it whenever a unit changes `.wiki/`, including when
  it is the only conflict. `--check` joins the pre-PR gate, and a stale index is
  on the state-doctor's drift checklist.
- **Ideas, the wiki's entry point.** Each of the app's major concepts gets a
  file, `.wiki/ideas/<slug>.md`: frontmatter for machines (summary, maturity,
  what it builds on, its anchor specs and decisions) and a body for readers
  (what it is, why, open questions, where to start). `ideas.md` is the
  one-line-per-idea index. Each idea's reading list and state are worked out
  from the graph into `graph.json`, never written by hand, and
  `wiki-graph.mjs --idea <slug>` prints the list top down: idea → specs →
  decisions → rules → containers → gotchas and terms. `/architect` places every
  request under an idea before classifying it, spawn context comes from the
  reading list, `architecture-audit` flags a diff outside its idea's
  containers, and every new spec and ADR is filed under an idea (a new concept
  is agreed with the user).

### What changed in 0.9.0

Four gaps a real multi-agent round found (two co-op majors that turned out to
be an unstated *who writes this*, review findings that were promised rows
never written or rows that could not fail, every leaf re-running the whole
suite, a guarded SKIP that stayed hollow after its dependency merged):

- **State owners.** Every piece of state a spec touches now needs a declared
  owner (`world` / `party` / `player` / `host-only` / `local`, or a named
  container) in its `## State` section. `/architect` refuses to spawn
  implementation while one is blank, `/seam` carries the owner across a
  seam, and the `concurrency` review lens checks the shipped code against
  what was declared.
- **Acceptance pre-audit.** `test-audit` gains `mode: spec`: one cheap,
  read-only pass over the spec's acceptance list, before any code exists,
  checking every criterion names a checkable row, its negative path, and (for
  shared `party`/`world` state) a two-actor row.
- **Gate profiles.** A spec declares its `gate_profile` (`content` / `feature`
  / `authority`), which sets a floor under the review lens set instead of
  relying on diff-sniffing alone — `architecture-audit` stays
  precondition-triggered on top of any profile.
- **Test tiers.** Projects declare a fast tier (logic tests + touched suites)
  and a full tier (`docs/procedures/test-tiers.md`): leaves run fast only, the
  orchestrator runs full once per round on a quiet machine, a guarded SKIP
  written while a dependency was in flight gets replaced by a real check once
  that dependency merges, and `fix` agents still never commit.

MIT licensed.
