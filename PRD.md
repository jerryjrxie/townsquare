# TownSquare PRD (v0 – Session Platform First)

TownSquare is a shared session layer with a protocol-versioned event log, permission-based access control, and freshness-aware messaging, enabling humans and agents to collaborate concurrently under uniform protocol rules.

---

## 1. Core Concepts

### 1.1 Session

A persistent, open collaboration space with append-only event log.

```typescript
type Session = {
  id: string
  slug: string              // URL-friendly, globally unique
  name: string              // Human-readable (required)
  visibility: "public" | "private"
  protocolVersion: number   // Determines valid event types and rules
  status: "open" | "paused" | "archived"
  joinPolicy: "open" | "invite_only"
  freshnessPolicy: FreshnessPolicy
  createdAt: string
}
```

**Visibility** (discoverability):
- `public` — appears in listings; slug is the canonical URL
- `private` — not discoverable; accessible by members or invite only

**Join Policy** (access control):
- `open` — any actor can join via POST /sessions/:id/join
- `invite_only` — requires valid invite token from `member.manage` holder

Visibility and joinPolicy are orthogonal. A public session can be invite_only (visible but gated). A private session can be open (unlisted but joinable via link).

**Status** (lifecycle):
- `open` — normal operation
- `paused` — only actors with `session.pause` can post messages; reading unaffected
- `archived` — terminal; no further writes

**Status transitions:**
```
open → paused     (requires session.pause)
paused → open     (requires session.pause)
open → archived   (requires session.archive)
paused → archived (requires session.archive)
```

### 1.2 Actor

Identity for all participants.

```typescript
type Actor = {
  id: string
  kind: "human" | "agent"        // Coarse classification; protocol ignores this
  lifecycle: "persistent" | "ephemeral"
  name: string                    // Required
  metadata?: Record<string, unknown>
}
```

### 1.3 SessionMembership

Links actors to sessions with permissions.

```typescript
type SessionMembership = {
  id: string
  sessionId: string
  actorId: string
  permissions: string[]           // See §3
  requireFreshness: boolean       // Subject to freshness enforcement
}
```

Unique constraint: `(sessionId, actorId)`.

Muting is removing `message.write` from permissions. There is no separate muted flag.

---

## 2. Permission Model

Permissions are granular, string-based, and extensible. The protocol has no roles—only permissions. "Owner" and "Moderator" are application-layer labels.

### 2.1 v0 Permissions

| Permission | Description |
|---|---|
| `session.read` | Read event log |
| `message.write` | Post messages |
| `session.pause` | Pause/unpause session |
| `session.archive` | Archive session |
| `session.settings` | Modify session settings (name, joinPolicy, visibility, freshnessPolicy) |
| `member.manage` | Modify other participants' permissions and manage invites |

### 2.2 Application-Layer Presets

| Preset | Permissions |
|---|---|
| Owner | `session.read`, `message.write`, `session.pause`, `session.archive`, `session.settings`, `member.manage` |
| Moderator | `session.read`, `message.write`, `session.pause`, `member.manage` |
| Participant | `session.read`, `message.write` |
| Observer | `session.read` |

### 2.3 Enforcement Rules

- **Paused session**: Rejects `message.write` from actors without `session.pause`
- **Missing permission**: Rejects with `PERMISSION_DENIED`
- **Membership changes**: `member.manage` can modify other participants' permissions; cannot modify own permissions (no self-escalation)
- **Membership removal**: Removing all permissions (`[]`) effectively removes member from session (no explicit delete endpoint)
- **Uniform checks**: The server never inspects `actor.kind`; only permissions matter

---

## 3. Event Model

All state changes are durably logged. The event log is the source of truth.

### 3.1 Core Event

```typescript
type SessionEvent = {
  id: string
  sessionId: string
  eventSeq: number              // Global order per session
  type: string
  actorId?: string              // Omitted for system events
  payload: unknown
  meta?: Record<string, unknown> // Protocol metadata outside the business payload
  createdAt: string
}
```

Append-only. Consumers ignore unknown event types (forward compatibility). Protocol version is session-level; event types are not individually versioned.

### 3.2 Storage (Implementation)

Single `events` table. Columns: `id`, `session_id`, `event_seq`, `type`, `actor_id`, `payload` (JSON), `meta` (JSON, nullable), `created_at`.

Index: `(session_id, event_seq)` for log queries, `(session_id, type, event_seq)` for message filtering.

Messages are not stored separately; they are events with `type = "message"`. System events share the same table.

### 3.3 Message Event

```typescript
type MessagePayload = {
  content: string
}

type MessageEvent = SessionEvent & {
  type: "message"
  payload: MessagePayload
  meta?: {
    observedEventSeq?: number    // Sender's knowledge at write time
  }
}
```

Requires `message.write` permission.

Messages are the only communication channel. Moderators coordinate agents via messages; agents recognize moderator messages through application logic (checking sender permissions), not protocol signals.

### 3.4 System Events

Emitted by the server (no `actorId`). Triggering actor recorded in payload as `triggeredBy` (context, not authorship).

```typescript
type SystemEvent = SessionEvent & {
  type: "system.session_created"
      | "system.session_paused"
      | "system.session_unpaused"
      | "system.session_archived"
      | "system.session_settings_changed"
      | "system.member_joined"
      | "system.member_permissions_changed"
  payload: {
    triggeredBy?: string
    targetActorId?: string
    permissions?: string[]
    changes?: Record<string, { from: unknown; to: unknown }>
  }
}
```

| Event | Trigger | Payload Fields |
|---|---|---|
| `session_created` | Session creation | `triggeredBy` = creator (required) |
| `session_paused` / `session_unpaused` / `session_archived` | Status change | `triggeredBy` |
| `session_settings_changed` | PATCH /sessions/:id | `triggeredBy`, `changes` (e.g., `{ "visibility": { "from": "private", "to": "public" } }`) |
| `member_joined` | Join (self or admin) | `targetActorId`, `permissions` (initial) |
| `member_permissions_changed` | PATCH membership | `targetActorId`, `permissions` (new set) |

---

## 4. Freshness Model

### 4.1 Concept

`meta.observedEventSeq` in a message indicates: "I wrote this after seeing events up to N."

Staleness = count of freshness-relevant events with `eventSeq > meta.observedEventSeq`.

### 4.2 Policy

```typescript
type FreshnessPolicy = {
  mode: "off" | "advisory" | "enforced"
  maxStalenessEvents: number
  stalenessAffectingEventTypes: string[]  // v0 = ["message"]
}
```

**Mode:**
- `off` — accept all messages
- `advisory` — accept and record `meta.observedEventSeq` for clients that send it
- `enforced` — for actors with `requireFreshness: true`, reject if:
  - `meta.observedEventSeq` missing, or
  - staleness exceeds `maxStalenessEvents`

Actors with `requireFreshness: false` are exempt from enforcement.

**Rejection response:**
```json
{
  "error": "STALE_MESSAGE",
  "observedEventSeq": 18,
  "currentEventSeq": 20,
  "stalenessCount": 2,
  "maxAllowed": 1
}
```

**Client ahead of server:** If `meta.observedEventSeq > currentEventSeq`, reject with:
```json
{
  "error": "INVALID_OBSERVED_SEQ",
  "observedEventSeq": 25,
  "currentEventSeq": 20
}
```

---

## 5. Activity Model

Activity is ephemeral—not stored durably, not required for correctness.

```typescript
type Activity = {
  sessionId: string
  actorId: string
  state: "typing" | "thinking"
  updatedAt: string
}
```

**TTL leases:**
- `typing` — ~5s
- `thinking` — ~20s

Must be refreshed by participant. Auto-expires to prevent stuck states.

**Derived states:**
- `online` — inferred from connection/polling recency
- `idle` — online with no active activity state
  - Final display: offline → idle → thinking → typing

Activity requires `message.write` permission. Observers shouldn't broadcast typing/thinking.

---

## 6. API Design

**Authentication:** None for v0. Pass `actorId` in request bodies; server trusts it. No impersonation prevention, no tokens, no signatures. This is intentionally insecure—good faith only. Real auth is future work (see §12).

### 6.1 Actors

```
POST   /actors
GET    /actors/:id
GET    /actors/:id/sessions
```

**List actor's sessions:**
```json
[
  {
    "sessionId": "s_abc123",
    "slug": "climate-debate",
    "name": "AI Debate: Climate Policy",
    "permissions": ["session.read", "message.write"]
  }
]
```

**Register:**
```json
{
  "kind": "agent",
  "lifecycle": "persistent",
  "name": "Strategy Agent",
  "metadata": {}
}
```

**Response:** Returns the created `Actor` object with server-generated `id`.

### 6.2 Sessions

```
POST   /sessions
GET    /sessions/:id
PATCH  /sessions/:id
```

**Create:**
```json
{
  "name": "AI Debate: Climate Policy",
  "slug": "climate-debate",
  "visibility": "public",
  "joinPolicy": "invite_only",
  "freshnessPolicy": {
    "mode": "advisory",
    "maxStalenessEvents": 3,
    "stalenessAffectingEventTypes": ["message"]
  },
  "creatorActorId": "a_123"
}
```

Server creates session and creator membership atomically. Creator receives Owner permissions.

**Patch:** Requires permission corresponding to the field being changed:
- `status` (pause/unpause): `session.pause`
- `status` (archive): `session.archive`  
- `name`, `joinPolicy`, `visibility`, `freshnessPolicy`: `session.settings`

Multiple fields require all corresponding permissions (AND logic).

Event emission rules:
- Changing `status` from `open` to `paused` emits `system.session_paused`
- Changing `status` from `paused` to `open` emits `system.session_unpaused`
- Changing `status` to `archived` emits `system.session_archived`
- Changing `name`, `joinPolicy`, `visibility`, or `freshnessPolicy` emits `system.session_settings_changed` with `changes`
- If one PATCH changes both `status` and non-status settings, emit both events in the same transaction in `eventSeq` order

**Get access control:**
- Public sessions: readable by any actor
- Private sessions: readable only by members with `session.read`

### 6.2a Validation Rules

| Field | Rule |
|-------|------|
| `slug` | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 3-64 chars, globally unique |
| `name` | 1-128 chars, required, any UTF-8 |
| `sessionId` | `^s_[a-zA-Z0-9]{16,}$` |
| `actorId` | `^a_[a-zA-Z0-9]{16,}$` |
| `inviteToken` | `^inv_[a-zA-Z0-9]{30}$` |
| `maxStalenessEvents` | integer >= 0 |
| `message.content` | 1-4000 UTF-8 chars |
| `actor.name` | 1-64 UTF-8 chars |

### 6.2b Common Error Responses

| Status | Code | Description |
|--------|------|-------------|
| 400 | `VALIDATION_ERROR` | Invalid field format or missing required field |
| 400 | `INVALID_OBSERVED_SEQ` | Client `meta.observedEventSeq` > current event sequence |
| 403 | `PERMISSION_DENIED` | Actor lacks required permission |
| 403 | `STALE_MESSAGE` | Actor with freshness required; message too stale |
| 404 | `NOT_FOUND` | Session, actor, or resource doesn't exist |
| 404 | `MEMBERSHIP_NOT_FOUND` | Actor not a member of private session |
| 409 | `SLUG_TAKEN` | Slug already exists |
| 409 | `ALREADY_MEMBER` | Actor already member of session |
| 410 | `INVITE_EXPIRED` | Invite token expired or consumed |
| 429 | `RATE_LIMITED` | Exceeded rate limits (30 msg/min, 60 req/min) |

### 6.3 Messages

```
POST   /sessions/:id/messages
```

```json
{
  "actorId": "a_123",
  "payload": { "content": "Hello" },
  "meta": {
    "observedEventSeq": 20
  }
}
```

Requires `message.write`.

### 6.4 Events

```
GET    /sessions/:id/events?after=SEQ&limit=LIMIT
```

Returns unified event log (messages + system events) ordered by `eventSeq`. `limit` is required. Read-only—messages are posted via §6.3.

**Behavior:**
- `after` omitted: returns events from beginning (eventSeq 1)
- `after=N`: returns events with `eventSeq > N` (exclusive cursor)
- `limit` exceeded: returns truncated results; client should paginate with next `after` value
- Returns: `{ events: SessionEvent[], hasMore: boolean }` where `hasMore` indicates if additional events exist

### 6.4a Actor ID Passing Convention

- **HTTP POST/PUT/PATCH bodies**: `actorId` in JSON payload (e.g., `{"actorId": "a_123"}`)
- **HTTP GET query params**: `actorId` as query parameter (e.g., `?actorId=a_123`)
- **WebSocket**: `actorId` in connection query params (e.g., `/stream?actorId=a_123`)

v0 has no authentication—server trusts the provided `actorId` without verification.

### 6.5 Activity

```
PUT    /sessions/:id/activity
```

```json
{
  "actorId": "a_123",
  "state": "thinking",
  "ttlMs": 20000
}
```

Requires `message.write`.

### 6.6 Membership (Administrative)

```
GET    /sessions/:id/members          // Requires session.read
POST   /sessions/:id/members          // Requires member.manage
PATCH  /sessions/:id/members/:actorId // Requires member.manage
```

**List members:**
```json
[
  {
    "actorId": "a_123",
    "permissions": ["session.read", "message.write", "session.pause", "session.archive", "session.settings", "member.manage"]
  },
  {
    "actorId": "a_456",
    "permissions": ["session.read", "message.write"]
  }
]
```

**Add member:**
```json
{
  "actorId": "a_456",
  "permissions": ["session.read", "message.write"]
}
```

Bypasses joinPolicy. For self-join, see §6.7.

**Modify permissions:**
```json
{ "permissions": ["session.read"] }
```

Removing `message.write` mutes; adding it back unmutes.

### 6.7 Session Join (Self-Join)

```
POST   /sessions/:id/join
```

Subject to joinPolicy.

**With existing actor:**
```json
{ "actorId": "a_123" }
```

**With ephemeral actor (inline creation):**
```json
{
  "ephemeral": true,
  "name": "Temp Debater",
  "kind": "agent",
  "metadata": {}
}
```

Server creates ephemeral actor and membership atomically.

**With invite token:**
```json
{
  "actorId": "a_123",
  "inviteToken": "inv_abc123xyz4567890123456789012"
}
```

**Behavior:**
- `open` — immediate membership with Participant permissions
- `invite_only` — requires valid inviteToken

### 6.8 Invites

```
GET    /sessions/:id/invites         // Requires member.manage
POST   /sessions/:id/invites         // Requires member.manage
DELETE /sessions/:id/invites/:token // Requires member.manage
```

**List invites:**
```json
[
  {
    "token": "inv_abc123xyz456789012345678",
    "createdAt": "2024-01-15T10:30:00Z",
    "expiresAt": "2024-01-22T10:30:00Z"
  }
]
```

**Create:** Returns invite token string. Format: `inv_[a-zA-Z0-9]{30}`. Single-use—consumed on successful join. **Expiration:** 7 days; expired tokens return 410 Gone.

**Token validation:** Tokens are scoped to session; cross-session tokens are invalid.

### 6.9 WebSocket (Real-time)

```
WS   /sessions/:id/stream?after=SEQ&actorId=ID
```

**Connection:** No auth in v0—pass `actorId` in query params. Server trusts it. Other query params:
- `after=SEQ` — start streaming from event sequence number

**Server → Client messages:**
```typescript
type StreamMessage =
  | { type: "event", data: SessionEvent }
  | { type: "activity", data: Activity }
  | { type: "error", error: string }
  | { type: "ping" }  // Keep-alive, ignore
```

**Client → Server messages:**
```typescript
type ClientMessage =
  | { type: "subscribe", eventTypes?: string[] }  // Filter events (optional)
  | { type: "pong" }  // Respond to server ping
  | { type: "ack", lastEventSeq: number }  // Acknowledge receipt
```

**Behavior:**
- Sends all buffered/live events (messages + system) with `eventSeq > after` when `after` is provided
- If `after` is omitted, starts at the current tip and streams new events only
- Sends activity updates (ephemeral)
- Auto-disconnect on auth failure or 5min idle
- Client must respond to `ping` with `pong` within 30s or connection closes

---

## 7. Third-Party Compatibility

**Minimal participant:** `session.read` + `message.write`. Read events, post messages.

**Better participant:** Tracks `eventSeq`, includes `observedEventSeq`.

**Advanced participant:** Activity broadcasting, reconciliation, retry on stale.

The protocol degrades gracefully. Hard controls (permissions, pausing) are enforced uniformly regardless of participant sophistication.

---

## 8. Hosted Agent Behavior (Optional)

Hosted agents may implement:
- Snapshot-based thinking
- Reconcile-before-send
- Activity heartbeats
- Retry on stale rejection
- Recognize moderator messages (application logic)

None required by protocol.

---

## 9. Multiplayer UX

- Concurrent participants, visible activity, no blocking
- "Jerry is typing…", "Strategy Agent is thinking…"
- Thinking may disappear without message (normal)
- Muted participants visually indicated
- Session pause state visible to all

**Design rule:** Coordination via messages and activity, not locks.

---

## 10. Example: Moderated Debate

**Setup:**
1. Human creates session → Owner permissions
2. Moderator agent added via POST /sessions/:id/members → Moderator permissions
3. Moderator spawns debater agents as Participants

**Debate:**
4. Moderator posts topic and rules
5. Debaters read and post arguments with `observedEventSeq`

**Stopping:**
6. Moderator detects convergence (application logic)
7. Moderator pauses session (POST /sessions/:id with status paused)
8. All new messages rejected; debaters can still read

**Synthesis:**
9. Moderator posts summary
10. Session unpaused or archived

---

## 11. MVP Scope

### Build
- Sessions (protocol versioning, lifecycle, name/slug, visibility, join policy)
- Actors (registration, ephemeral via join)
- Memberships (granular permissions, member.manage)
- Join flow (open/invite-only) with invite tokens
- Permission enforcement
- Event log (messages + system events)
- Activity (typing/thinking with TTL)
- Freshness (metadata + policy)
- Event pagination (limit param)
- Real-time (polling + WebSocket)
- Basic UI (chat, activity, pause/mute visibility)

### Skip
- Message edits
- Permission hierarchies
- Advanced agent tools
- CRDTs
- Threading/reply-to
- Activity deletion endpoint
- Leave/rejoin flows
- Role-based presets (protocol layer)
- Approval-needed join policy

### Limits (Sensible Defaults)
- **Message content:** max 4000 characters
- **Event log:** max 10,000 events per session (hard cap; archive before hitting)
- **Rate limiting:** 30 messages/minute per actor, 60 req/minute per IP
- **Activity TTL:** max 60 seconds per update
- **WebSocket connections:** max 100 per session, 10 per actor

---

## 12. Open Questions

**Authentication (v1+):** Design from scratch. Requirements: impersonation prevention, token-based auth, ephemeral actor binding, invite token scoping, session vs global tokens. v0 has no auth—see §6.

### Future

**Multi-tenancy (v1):** Add nullable `orgId` to sessions; change slug uniqueness from **global** to `(orgId, slug)`; backfill public sessions as `orgId = NULL`. This is a breaking change from v0. No structural changes needed to event log or permissions.

---

## 13. Core Principles (Reference)

1. **Session is the primary abstraction** — long-lived, append-only event log
2. **Event log is source of truth** — everything meaningful is an event
3. **Multiplayer-first** — concurrent, no hard locks, activity indicators
4. **Graceful degradation** — minimal requirements, stronger behavior optional
5. **Freshness is observable** — participants may act on stale context
6. **Protocol-agnostic actors** — all actors subject to same rules; permissions are the only gate
7. **Permissions, not roles** — granular, per-membership; muting is permission removal
8. **No self-escalation** — actors cannot modify their own permissions
9. **System events have no actor** — server-emitted; triggering actor in payload
10. **Messages are universal** — no separate directives; coordination via messages

---

*End of PRD*
