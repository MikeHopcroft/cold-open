# Spikes

- [Foundry agents](foundry-agents/README.md): Configure and deploy Azure Foundry
  agents; explore A2A delegation and reuse of saved context.
- [Authenticated remote tools](foundry-remote-tools/README.md): Let a Foundry
  agent call tools on an ngrok-exposed service using Microsoft Entra ID authentication.
- [Dolt story tree](dolt-story-tree/README.md): Model a cold-open tree in Dolt
  and demonstrate cloning, branching, modification, commits, session isolation,
  and bounded merge behavior.
- [Hydrate -> Immer -> Persist](hydrate-immer-persist/README.md): Demonstrate
  lossless story hydration, Immer edits, stable entry ids, and transactional
  persistence to Dolt with stale-state rejection.
- [Semantic operations](semantic-operations/README.md): Demonstrate explicit
  editing operations, atomic batches, turn ownership, serialized writes,
  and recoverable saves instead of inferring intent from edited snapshots.

## Storage and editing journal

Keep this brief: motivation, observed learning, and intended next step for each
experiment. Detailed evidence and limitations belong in each spike's README.
These entries explain our direction, not adopted architecture decisions.

### Dolt story tree

**Motivation:** Verify that local Dolt can store a story graph and support
branching, history, session isolation, and bounded merge cases.
**Learning:** The SQL-server approach worked for those scenarios, including
explicit conflict inspection and resolution. A live database needed publishing
to a local remote before cloning; raw row merges are not story-level validation.
**Next:** Make edits easier to express without SQL while preserving identity
and storage details.

### Hydrate -> Immer -> Persist

**Motivation:** Edit normalized JavaScript state naturally and persist changes
without losing types, ordering, or shared-reference identity.
**Learning:** Lossless hydration and stable entry ids worked: moves modify an
existing occurrence and copies create a new one. Before/after comparison was
more useful than direct patch translation, but introduces reconciliation work.
Stale checks need working-state content as well as HEAD, and advisory locking
protects only cooperating writers.
**Next:** Test whether explicit semantic operations and the single-turn-owner
model simplify the write path while retaining atomicity and clear failures.

### Semantic operations

**Motivation:** Carry move/copy/set/delete intent directly rather than infer it
from final state, and centralize mutations behind a turn-aware gateway.
**Learning:** Direct operations removed whole-state persistence reconciliation.
Atomic batches, durable versions, and advisory branch locks rejected stale and
unauthorized requests; a sealed turn marker enabled recovery around the separate
SQL/Dolt commit boundary. This still requires cooperating writers, final graph
validation, and explicit handling of lost responses.
**Next:** Exercise semantic merge cases on stable identities, then measure
manuscript-scale behavior before choosing scoped loading/validation. Deepen
turn recovery once the deployment and request-retry model are agreed.
