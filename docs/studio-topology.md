# MysticEgo Studio — Orchestra primary, replicas and federation

Status: local identity declaration and fail-closed startup guard implemented in this branch; authenticated replica enrollment, replication, promotion and federation are not implemented.

## Domain boundaries

A Studio is a sovereign administration and data domain, not the name of a repository or a single VPS. StudioId is immutable and generated independently for each new studio. It owns Auth namespace, policies, users, roles, World, assets, budgets, service connections and release policy. A studio may be independent even when using unmodified upstream releases. A fork is not proof of either trust or cluster membership.

An Orchestra instance has a unique InstanceId (matches the local node ID). A replica belongs to the same StudioId and has a binding to that studio's PrimaryInstanceId. It is subordinate to the studio authority and may not create its own rules, owners, registration namespace, cloud accounts or release source. A separately administered Orchestra is the primary of its own studio, even if its owner happens to own another studio too.

| Entity | Identity | Authority |
| --- | --- | --- |
| Studio | StudioId | Own users, rules, roles, keys, budget, release policy |
| Primary Orchestra | StudioId + InstanceId | Current elected authoritative writer; studio policy |
| Replica Orchestra | Same StudioId, different InstanceId | Scoped cluster membership; follows studio authority |
| Independent studio | Different StudioId and primary | Own authority, no inherited permissions |
| Federation peer | Different StudioId + verified peer identity | Explicit mutually approved capabilities only |

```mermaid
flowchart LR
  subgraph A["Studio A — один trust domain"]
    AP["Primary A"] -->|"policy / releases / commands"| AR1["Replica A1"]
    AP --> AR2["Replica A2"]
    AP --> S["Auth / DB / Vault / durable jobs"]
    AR1 -.-> S
    AR2 -.-> S
  end
  subgraph B["Studio B — отдельный trust domain"]
    BP["Primary B"] --> BR["Replica B1"]
    BP --> T["Auth / DB / Vault B"]
  end
  AP <-->|"Federation: scoped grants"| BP
```

## Current code and configuration

StudioTopology.Read reads only trusted local configuration. Optional for existing installations: all four values absent produces legacy-unclassified, not implicitly trusted primary or peer. Partial or inconsistent configuration fails startup. Example environment keys:

- Studio__Id: independently generated nonempty UUID, stable across all instances of this studio.
- Studio__InstanceId: UUID matching the local Orchestra NodeId.
- Studio__PrimaryInstanceId: same as InstanceId for a primary; distinct for a replica.
- Studio__Role: primary or replica.

StudioId must differ from instance IDs. Declared primary requires the local ID to equal the primary ID. The role is a local deployment declaration, not a proof of remote authority. The owner-only GET /api/v1/orchestra/studio-topology and the Capacity & resilience panel expose the declaration. No credentials or remote topology is returned. The current full Orchestra service deliberately refuses startup with role replica before starting writers; do not change a replica to primary manually to bypass the guard. Existing unclassified installs keep current behavior and cannot be considered enrolled HA members by this feature. No actual cluster state is replicated.

## Target: replica registration and lifecycle

CloudDesk first-run must offer: create independent studio, manage existing studio, or provision a subordinate replica of an existing studio. Replica enrollment must start with an authenticated owner of that studio, a one-use expiring invitation bound to StudioId/instance and intended role, independently verified endpoint and node public key, mutual TLS and a short-lived node credential. Server-owned registry decides membership; never trust a claimed StudioId, hostname, copied database, DNS discovery, or source repository. Invitations are atomically consumed and auditable. Private keys are generated on the node and never included in public installers. Legacy replicas must be explicitly migrated and checked; same StudioId alone grants nothing.

Lifecycle: pending → enrolled → synchronizing → standby-ready → serving (only with appropriate leases) → draining → revoked. Health, version compatibility, replication lag, verified state/digest and backup restoration determine readiness. Primary controls configuration, desired version, signed release, work admission and permissions. Replicas receive least-privilege credentials, not the owner's GitHub/Timeweb token, root SSH private key or unrestricted administrative session. Secret distribution for actual service dependencies is separately scoped and audited. Revocation removes membership, routes, credentials and write leases. Decommission erases retained sensitive state under the studio retention policy.

## Target: HA and authority

Primary is a role, not an eternal physical machine. During normal service only the current lease holder may commit authoritative singleton mutations. If the primary fails, an authenticated cluster coordinator with quorum/fencing (external witness or suitable consensus service) may promote an eligible replica. The previous primary must be fenced before another writer is admitted; if quorum or consistency cannot be established, stop authoritative writes, not automatically choose a winner. Studio policies, user identities and ownership stay unchanged. A recovered former primary rejoins as standby after reconciliation. Never allow an independent studio to acquire this lease by federation.

Use shared/replicated transactional DB, durable idempotent jobs, replicated asset storage, shared protected Auth keys only within the authorized trust domain, consistent public service address, health and load balancer, distributed SignalR and fenced singletons (billing, deployments, updater, world simulation). Before active-active reads/writes, verify each mutable component; current node registries and local jobs require migration. Staged releases and rollback are coordinated by the same studio authority. Define and test RPO/RTO, partitions, loss of quorum, delayed replication, failback and disaster recovery.

## Target: independent studio federation

Distinct StudioIds, issuers, signing keys and role namespaces. Two owners independently approve peer linkage and selected scopes; revocation is unilateral. No parent-child relationship. Same owner in two studios still authenticates to each independently. Federation may share consented profile assertions, licensed asset catalogs/models/animations, bounded compute or world events. Federated user key is (issuer/studio, subject); no password transfer or implicit account merging, no import of remote administrator roles, no uncontrolled cross-studio write. Foreign assets preserve provenance, rights and revocation; no disallowed VRoid Hub model export. A foreign GPU may serve a scoped workload but does not become an Orchestra replica or gain access to the main database. A foreign studio cannot change another studio's release policy, balance or administrative rights.

## Acceptance gates

- Fresh installation produces distinct identity, no embedded developer credentials; copied or malformed declarations never establish enrollment.
- Legacy deployments remain unclassified until explicit migration; independently provisioned studios receive unique IDs and keys.
- Reject duplicate instance IDs, invalid primary binding, expired/replayed invites, wrong cert/issuer, revoked membership and cross-studio tokens.
- Replica startup remains blocked until real cluster runtime and fencing are implemented and tested.
- Verify loss of primary, partition, loss of quorum, delayed replica, conflicting leases, recovery and safe failback; no double provider charges or duplicated world mutations.
- Federation permissions tested both directions, revoked access denied; peer cannot manage local infrastructure or promote itself.

See [infrastructure connections](infrastructure-connections.md) and [capacity and resilience](capacity-resilience.md).
