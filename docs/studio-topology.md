# MysticEgo Studio — Orchestra primary, replicas and federation

Status: local identity declaration, fail-closed startup guard, owner-managed candidate registry and offline proof of key possession implemented in this branch. Authenticated replica enrollment, replication, promotion and federation are not implemented.

## Domain boundaries

A Studio is a sovereign administration and data domain, not the name of a repository or a single VPS. StudioId is immutable and generated independently for each new studio. It owns local administrative Auth/ACL, policies, roles, studio resources, assets, budgets, service connections and release policy. Official federation members share global player identities and a common game; independent administration does not imply separate player registration. See [Audit federation](audit-federation.md). A studio may be independent even when using unmodified upstream releases. A fork is not proof of either trust or cluster membership.

An Orchestra instance has a unique InstanceId (matches the local node ID). A replica belongs to the same StudioId and has a binding to that studio's PrimaryInstanceId. It is subordinate to the studio authority and may not create its own rules, owners, registration namespace, cloud accounts or release source. A separately administered Orchestra is the primary of its own studio, even if its owner happens to own another studio too.

| Entity | Identity | Authority |
| --- | --- | --- |
| Studio | StudioId | Local memberships, rules, roles, keys, budget, release policy |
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

## Implemented: candidate registry and proof of key possession

Orchestra → Инфраструктура → Студии и клоны. Separate lists for subordinate replicas and independent studio candidates. This is a single-authority local inventory, not a live distributed topology.

- Requires the explicitly configured primary StudioTopology and owner UUID (DevelopmentTeam__OwnerId). Device credentials and ordinary/approved developer accounts do not qualify. No public registration, automatic discovery, remote calls or provisioning.
- Persistent StudioRegistration records use NodeState.Data. Replica must have local StudioId and a different InstanceId; peer must have different StudioId and InstanceId. Duplicate instance IDs, fingerprints and duplicate external StudioId entries are rejected, including revoked entries. Up to 500 records; no automatic deletion. Local studio/primary binding is checked before reading or mutating. Writes are serialized within the current single process; distributed transaction/fencing is not implemented.
- Owner supplies RSA 2048–4096-bit public key (DER SubjectPublicKeyInfo in Base64). SHA-256 fingerprint must be independently verified with the intended node owner. Registration challenge binds local studio and primary, remote studio and instance, role, registration ID, fingerprint, expiry and 256-bit random nonce. RSA/SHA-256 PKCS#1 v1.5 signature proves possession only.
- Status: pending → key-verified or expired/revoked. Renewal changes the nonce and expiry (15 minutes); old proof becomes invalid. Successful proof consumes the challenge. Revocation clears it. Revoked identities cannot be reused in this increment; a reviewed key-rotation/re-enrollment flow is required later. Key verification does not establish a remote owner's authority or mutual consent; does not issue a certificate, token, operational grant, route or lease.
- Never submit a private key to Orchestra. Do not reuse Auth/SSH/GitHub private keys for this purpose. A dedicated candidate key is generated on the target node, kept local and protected with permissions. The owner must verify the target's identity separately.

Owner-only endpoints:
GET /api/v1/orchestra/studio-registry
POST /api/v1/orchestra/studio-registry (kind, studioId, instanceId, name, publicKey)
POST /api/v1/orchestra/studio-registry/{id}/proof (signature)
POST /api/v1/orchestra/studio-registry/{id}/renew
POST /api/v1/orchestra/studio-registry/{id}/revoke

Manual proof on the candidate Linux host, using OpenSSL (run once in a new private directory, do not overwrite an existing identity):

```bash
umask 077
mkdir studio-registration && cd studio-registration
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out node-key.pem
openssl pkey -in node-key.pem -pubout -outform DER | openssl base64 -A
```

Copy only the displayed public key into the owner UI. Verify the independent fingerprint via:

```bash
openssl pkey -in node-key.pem -pubout -outform DER | openssl dgst -sha256
```

Save the exact challenge text from the UI as UTF-8 with LF separators, no BOM and no trailing newline, into challenge.txt. After verifying its role and both studio/instance identities:

```bash
openssl dgst -sha256 -sign node-key.pem challenge.txt | openssl base64 -A
```

Return only the Base64 signature to the initiating owner. Do not sign unexplained challenges. This is an interim offline procedure; CloudDesk pairing and remote consent are still pending.

Smoke fixtures validate role separation and signature binding/tampering, renewal, wrong keys, malformed signatures. Persistent integration, restart/concurrent mutation and HTTP auth tests are still required.

## Target: replica registration and lifecycle

CloudDesk first-run must offer: create independent studio, manage existing studio, or provision a subordinate replica of an existing studio. Replica enrollment must start with an authenticated owner of that studio, a one-use expiring invitation bound to StudioId/instance and intended role, independently verified endpoint and node public key, mutual TLS and a short-lived node credential. Server-owned registry decides membership; never trust a claimed StudioId, hostname, copied database, DNS discovery, or source repository. Invitations are atomically consumed and auditable. Private keys are generated on the node and never included in public installers. Legacy replicas must be explicitly migrated and checked; same StudioId alone grants nothing.

Lifecycle: pending → enrolled → synchronizing → standby-ready → serving (only with appropriate leases) → draining → revoked. Health, version compatibility, replication lag, verified state/digest and backup restoration determine readiness. Primary controls configuration, desired version, signed release, work admission and permissions. Replicas receive least-privilege credentials, not the owner's GitHub/Timeweb token, root SSH private key or unrestricted administrative session. Secret distribution for actual service dependencies is separately scoped and audited. Revocation removes membership, routes, credentials and write leases. Decommission erases retained sensitive state under the studio retention policy.

## Target: HA and authority

Primary is a role, not an eternal physical machine. During normal service only the current lease holder may commit authoritative singleton mutations. If the primary fails, an authenticated cluster coordinator with quorum/fencing (external witness or suitable consensus service) may promote an eligible replica. The previous primary must be fenced before another writer is admitted; if quorum or consistency cannot be established, stop authoritative writes, not automatically choose a winner. Studio policies, user identities and ownership stay unchanged. A recovered former primary rejoins as standby after reconciliation. Never allow an independent studio to acquire this lease by federation.

Use shared/replicated transactional DB, durable idempotent jobs, replicated asset storage, shared protected Auth keys only within the authorized trust domain, consistent public service address, health and load balancer, distributed SignalR and fenced singletons (billing, deployments, updater, world simulation). Before active-active reads/writes, verify each mutable component; current node registries and local jobs require migration. Staged releases and rollback are coordinated by the same studio authority. Define and test RPO/RTO, partitions, loss of quorum, delayed replication, failback and disaster recovery.

## Target: independent studio federation

Distinct StudioIds, administrative issuers, signing keys and role namespaces. Two owners independently approve peer linkage and selected scopes; revocation is unilateral. No parent-child relationship. Official federation admission is an additional gate. All admitted studios use one global player identity (trusted federation issuer + GlobalUserId); local memberships and administrator permissions remain independent. No separate registration for a player in each official studio. Isolated deployments and legacy identities use (issuer, subject) until explicitly migrated; no password transfer or implicit account merging, no import of remote administrator roles, no uncontrolled cross-studio write. Federation may share consented profiles, licensed assets, bounded compute and authorized events in the common world. Foreign assets preserve provenance, rights and revocation; no disallowed VRoid Hub model export. A foreign GPU may serve a scoped workload but does not become an Orchestra replica or gain access to the main database. A foreign studio cannot change another studio's release policy, balance or administrative rights.

## Acceptance gates

- Fresh installation produces distinct identity, no embedded developer credentials; copied or malformed declarations never establish enrollment.
- Legacy deployments remain unclassified until explicit migration; independently provisioned studios receive unique IDs and keys.
- Reject duplicate instance IDs, invalid primary binding, expired/replayed invites, wrong cert/issuer, revoked membership and cross-studio tokens.
- Replica startup remains blocked until real cluster runtime and fencing are implemented and tested.
- Verify loss of primary, partition, loss of quorum, delayed replica, conflicting leases, recovery and safe failback; no double provider charges or duplicated world mutations.
- Federation permissions tested both directions, revoked access denied; peer cannot manage local infrastructure or promote itself.

See [infrastructure connections](infrastructure-connections.md) and [capacity and resilience](capacity-resilience.md).
