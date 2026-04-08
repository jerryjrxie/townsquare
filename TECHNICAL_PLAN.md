# TownSquare Technical Plan

## 1. Goals

Implement the v0 PRD as a type-safe multiplayer session platform with:

- TypeScript end-to-end
- Bun as package manager and runtime
- Hono for the full backend server
- Hono RPC for frontend/backend type safety
- TanStack on the frontend
- shadcn/ui for frontend components
- Chat SDK on the frontend
- AI SDK on the backend for hosted agents
- Drizzle + Postgres on the backend
- Effect v4 for backend/domain/agent orchestration
- clean separation between protocol enforcement and hosted-agent runtime
- initial deployment that works with Vercel for the frontend while keeping the backend portable and self-hostable

## 2. Repo Shape

Keep the repo lean:

```text
/apps
  /web
  /server
/tests
  /e2e
/infra
/docs
```

There should not be a separate `shared/` package at this stage.

Why:

- Hono RPC can provide the type-safe API surface directly from the backend
- avoids duplicate contract definitions
- keeps the repo small while the product is still greenfield

## 3. Core Technical Decisions

### 3.1 Tooling

- Bun workspaces
- TypeScript project references
- Ultracite with `oxlint` and `oxfmt`
- Vitest for unit/integration tests
- Playwright for TypeScript E2E

### 3.2 Protocol Versioning

Sessions carry a `protocolVersion` field (default: 0). This determines:
- Valid event types the server will accept
- Freshness policy validation rules
- Permission set availability

**Implementation:**
- Store `protocol_version` integer on `sessions` table
- Validate event types against versioned allowlist before append
- Reject unknown event types with `UNSUPPORTED_EVENT_TYPE` error
- Migration strategy: bump version only with breaking schema changes

### 3.3 Backend Framework

Use Hono for the entire backend:

- REST endpoints
- RPC routes
- middleware
- WebSocket upgrade entrypoints

Use Hono RPC as the main type-safety mechanism between `apps/server` and `apps/web`.

Important rule:

- the frontend may import server-exported RPC types/contracts
- the frontend must not import server runtime-only code like DB wiring, agent internals, or secrets/config loaders

### 3.3 Validation Layer

Implement strict input validation matching PRD §6.2a:

| Field | Validation Rule |
|-------|----------------|
| `slug` | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 3-64 chars, globally unique |
| `name` | 1-128 chars, required, any UTF-8 |
| `sessionId` | `^s_[a-zA-Z0-9]{16,}$` |
| `actorId` | `^a_[a-zA-Z0-9]{16,}$` |
| `inviteToken` | `^inv_[a-zA-Z0-9]{30}$` |
| `maxStalenessEvents` | integer >= 0 |
| `message.content` | 1-4000 UTF-8 chars |
| `actor.name` | 1-64 UTF-8 chars |

**Error Response Format:**
```json
{
  "error": "VALIDATION_ERROR",
  "field": "slug",
  "message": "Invalid format: must be lowercase alphanumeric with hyphens"
}
```

### 3.4 Frontend Stack

Frontend stack:

- TanStack Router
- TanStack Query
- shadcn/ui
- Chat SDK

Role of Chat SDK:

- use it for chat-oriented FE interaction patterns and message/thread UX where it helps
- do not let it dictate the entire app architecture if TownSquare screens need custom multiplayer UI outside its abstractions

Role of TanStack:

- routing
- server-state coordination
- cache reconciliation around live session data

### 3.5 Backend Stack

Backend stack:

- Hono on Bun
- Drizzle ORM
- PostgreSQL
- Redis
- Effect v4
- AI SDK for hosted agents

Use Drizzle for:

- schema definitions
- migrations
- typed Postgres access

Use Redis for:

- activity leases
- fanout/pubsub
- rate limiting

Use Effect v4 for:

- protocol services
- orchestration
- retries/timeouts
- background agent workflows
- stale retry/reconcile logic
- freshness calculations and staleness enforcement

#### Freshness Implementation

**Staleness Calculation:**
```typescript
staleness = count of events with:
  - eventSeq > meta.observedEventSeq
  - type in freshnessPolicy.stalenessAffectingEventTypes
```

**Enforcement Logic:**
- `mode: "off"` — accept all, ignore `observedEventSeq`
- `mode: "advisory"` — accept all, record `observedEventSeq` in meta if provided
- `mode: "enforced"` — for actors with `requireFreshness: true`:
  - Reject if `observedEventSeq` missing
  - Reject if `observedEventSeq > currentEventSeq` (INVALID_OBSERVED_SEQ)
  - Reject if staleness > `maxStalenessEvents` (STALE_MESSAGE)

**Error Responses:**
```json
// STALE_MESSAGE
{
  "error": "STALE_MESSAGE",
  "observedEventSeq": 18,
  "currentEventSeq": 20,
  "stalenessCount": 2,
  "maxAllowed": 1
}

// INVALID_OBSERVED_SEQ
{
  "error": "INVALID_OBSERVED_SEQ",
  "observedEventSeq": 25,
  "currentEventSeq": 20
}
```

#### Activity TTL Leases

Redis-backed ephemeral activity state with automatic expiration:

**TTL Rules:**
- `typing` — 5 seconds (must refresh to maintain)
- `thinking` — 20 seconds (must refresh to maintain)
- Max allowed TTL: 60 seconds per update (reject if client requests longer)

**Implementation:**
```typescript
// Redis key: activity:{sessionId}:{actorId}
// Value: { state: "typing" | "thinking", updatedAt: ISO8601 }
// TTL: based on state type
```

**Lease Renewal:**
- Client PUT /sessions/:id/activity with `ttlMs` parameter
- Server validates ttlMs <= 60000 (60s max)
- Redis SET with NX/XX and TTL atomically
- Auto-expire on no refresh (state disappears)

**Querying Activity:**
- WebSocket streams activity updates in real-time
- REST: include in session context if needed (derived from Redis)

Use AI SDK on the backend for:

- provider/model abstraction
- hosted-agent execution
- streaming model interaction

Start with Fireworks as the first provider.

## 4. Architecture

## 4.1 Frontend

`apps/web` responsibilities:

- actor bootstrap flows
- session list/create UX
- session timeline
- message composer
- live activity indicators
- member/settings/invite panels
- consuming Hono RPC client types

Recommendation:

- use Chat SDK where it improves chat/message UX
- keep core session/product UI in standard React + TanStack patterns

## 4.2 Backend

`apps/server` responsibilities:

- actors, sessions, memberships, invites
- event append/read APIs
- freshness enforcement
- permission enforcement
- activity leases
- WebSocket stream
- hosted-agent runtime

**Event Log Constraints:**
- Hard cap: 10,000 events per session (PRD §11)
- Check event count before append
- Reject new messages with `SESSION_FULL` error if cap reached
- Force session archival before hitting cap
- Index: `(session_id, event_seq)` for log queries
- Index: `(session_id, type, event_seq)` for message filtering

**System Event Emission Rules:**

All state changes emit system events atomically with the change:

| Trigger | System Event | Payload Fields |
|---------|--------------|----------------|
| Session creation | `system.session_created` | `triggeredBy` = creator (required) |
| Status: open→paused | `system.session_paused` | `triggeredBy` |
| Status: paused→open | `system.session_unpaused` | `triggeredBy` |
| Status: archived | `system.session_archived` | `triggeredBy` |
| Settings PATCH | `system.session_settings_changed` | `triggeredBy`, `changes` object |
| Member add | `system.member_joined` | `targetActorId`, `permissions` |
| Member permissions PATCH | `system.member_permissions_changed` | `targetActorId`, `permissions` (new set) |

**Multi-field PATCH behavior:**
- If one PATCH changes both status and settings, emit both events
- Same transaction, ordered by `eventSeq` (status event first)
- System events have no `actorId` (server-emitted)
- Triggering actor recorded in payload as `triggeredBy`

Recommended internal split:

```text
/apps/server/src
  /index.ts
  /app.ts
  /env.ts
  /routes
  /rpc
  /middleware
  /db
    /client.ts
    /schema.ts
    /relations.ts
    /migrations
  /protocol
  /agents
    /runtime.ts
    /providers
      /fireworks.ts
  /realtime
```

Boundary rule:

- `protocol/` owns session-platform logic
- `agents/` owns hosted-agent execution
- hosted agents still act through protocol rules, not private shortcuts

## 4.3 Protocol vs Agent Runtime

This is the most important backend boundary.

Protocol layer owns:

- permissions
- joins/invites
- event storage
- freshness checks
- session lifecycle
- activity validity

Agent runtime owns:

- model/provider selection
- prompt assembly
- think/reconcile/send loop
- stale retries
- activity heartbeat emission

The protocol must not care how the agent reasons. The agent runtime must obey the same protocol constraints as any other participant.

## 4.4 WebSocket Protocol

**Connection:** `WS /sessions/:id/stream?after=SEQ&actorId=ID`

**Connection Limits:**
- Max 100 WebSocket connections per session
- Max 10 connections per actor per session
- Auto-disconnect after 5 minutes idle

**Server → Client Messages:**
```typescript
type StreamMessage =
  | { type: "event", data: SessionEvent }
  | { type: "activity", data: Activity }
  | { type: "error", error: string }
  | { type: "ping" }  // Keep-alive, 30s interval
```

**Client → Server Messages:**
```typescript
type ClientMessage =
  | { type: "subscribe", eventTypes?: string[] }  // Filter events (optional)
  | { type: "pong" }  // Respond to server ping within 30s
  | { type: "ack", lastEventSeq: number }  // Acknowledge receipt
```

**Streaming Behavior:**
- `after=SEQ`: Send all events with `eventSeq > SEQ` (historical + live)
- `after` omitted: Start at current tip, stream new events only
- Activity updates are ephemeral (not stored, streamed only)
- Client must respond to `ping` with `pong` within 30s or connection closes

**Message Framing:** JSON text frames over WebSocket

## 5. Type Safety Model

Use Hono RPC instead of a separate shared contracts package.

Recommended pattern:

- define route shapes in the server
- export the app/client type surface needed by the frontend
- instantiate the Hono RPC client in the frontend from that exported server type

This should be the only cross-app type dependency for API contracts.

## 6. Data Layer

Use Postgres + Drizzle.

Core tables:

- `actors`
- `sessions`
- `session_memberships`
- `session_invites`
- `events`

### 6.1 Invite Token System

**Token Format:**
- Pattern: `inv_[a-zA-Z0-9]{30}` (30 random alphanumeric chars after prefix)
- Single-use: consumed on successful join
- Scoped to session: tokens only valid for the session they were created for
- Expiration: 7 days from creation
- Expired/consumed tokens return 410 Gone

**Lifecycle:**
```typescript
// POST /sessions/:id/invites — creates token
{ "token": "inv_abc123xyz4567890123456789012", "expiresAt": "2024-01-22T10:30:00Z" }

// POST /sessions/:id/join — consumes token
{ "actorId": "a_123", "inviteToken": "inv_abc123xyz4567890123456789012" }
```

**Storage:** `session_invites` table with `token`, `session_id`, `created_at`, `expires_at`, `consumed_at` (nullable)

### 6.2 Self-Join Flow

**Endpoint:** `POST /sessions/:id/join`

**Join Policy Enforcement:**

| joinPolicy | Requirements | Result |
|------------|---------------|--------|
| `open` | No token required | Immediate membership with Participant permissions |
| `invite_only` | Valid invite token | Membership with specified permissions |

**Ephemeral Actor Creation:**

Request with inline actor creation:
```json
{
  "ephemeral": true,
  "name": "Temp Debater",
  "kind": "agent",
  "metadata": {}
}
```

**Atomic Transaction:**
1. Create ephemeral actor with `lifecycle: "ephemeral"`
2. Create membership with Participant preset permissions
3. Emit `system.member_joined` event
4. All steps in single transaction (fail together)

**Error Cases:**
- `ALREADY_MEMBER` (409) — actor already in session
- `INVITE_EXPIRED` (410) — token invalid/expired/consumed
- `PERMISSION_DENIED` (403) — private session without membership

### 6.3 Permission Presets

Application-layer constants (protocol has no roles):

```typescript
const PERMISSION_PRESETS = {
  Owner: ["session.read", "message.write", "session.pause", "session.archive", "session.settings", "member.manage"],
  Moderator: ["session.read", "message.write", "session.pause", "member.manage"],
  Participant: ["session.read", "message.write"],
  Observer: ["session.read"]
}
```

**Default Permissions:**
- Self-join with `open` policy: Participant preset
- Admin-add via POST /members: specified by admin
- Creator on session creation: Owner preset

**Muting:** Removing `message.write` from permissions (no separate muted flag)

Drizzle guidance:

- schema definitions live in `apps/server/src/db/schema.ts`
- relations live in `apps/server/src/db/relations.ts`
- migrations live in `apps/server/src/db/migrations`
- transport types should not be derived from Drizzle table objects directly into the frontend

## 7. Hosted Agents

Hosted agents are backend-managed participants.

Use AI SDK on the backend for:

- model calls
- provider abstraction
- streaming output
- future tool execution integration

Initial hosted-agent flow:

1. subscribe to session changes
2. build session snapshot
3. emit thinking activity
4. generate response via AI SDK
5. reconcile with latest event sequence
6. send through protocol API/service
7. retry on stale rejection when policy allows

## 8. Deployment

Initial deployment target:

- `apps/web` on Vercel
- `apps/server` on a portable Bun-friendly host

Recommendation:

- do not optimize the backend around Vercel serverless constraints
- keep the backend deployable to container/VM/self-hosted platforms from day one

## 9. Testing

### Unit

- permission checks
- status transitions
- freshness calculations
- invite/session rules

### Integration

- Hono route behavior
- Hono RPC contract behavior
- Drizzle transactions
- event sequencing
- join/invite/membership flows
- stale message rejection

### E2E

- create session
- join session
- send/receive messages
- activity visibility
- pause/mute visibility
- invite-only access

## 10. Error Code Taxonomy

Standard error response format:
```json
{
  "error": "ERROR_CODE",
  "message": "Human readable description",
  "details": {} // Context-specific fields
}
```

| Status | Code | Description | Details Fields |
|--------|------|-------------|----------------|
| 400 | `VALIDATION_ERROR` | Invalid field format or missing required field | `field`, `message` |
| 400 | `INVALID_OBSERVED_SEQ` | Client `meta.observedEventSeq` > current event sequence | `observedEventSeq`, `currentEventSeq` |
| 403 | `PERMISSION_DENIED` | Actor lacks required permission | `required`, `actorId` |
| 403 | `STALE_MESSAGE` | Actor with freshness required; message too stale | `observedEventSeq`, `currentEventSeq`, `stalenessCount`, `maxAllowed` |
| 404 | `NOT_FOUND` | Session, actor, or resource doesn't exist | `resource`, `id` |
| 404 | `MEMBERSHIP_NOT_FOUND` | Actor not a member of private session | `actorId`, `sessionId` |
| 409 | `SLUG_TAKEN` | Slug already exists | `slug` |
| 409 | `ALREADY_MEMBER` | Actor already member of session | `actorId` |
| 410 | `INVITE_EXPIRED` | Invite token expired or consumed | `token` |
| 410 | `SESSION_FULL` | Event log at 10,000 event cap | `eventCount`, `maxEvents` |
| 429 | `RATE_LIMITED` | Exceeded rate limits (30 msg/min, 60 req/min) | `retryAfter` |

**Implementation:**
- Error codes as string constants in `apps/server/src/protocol/errors.ts`
- Error handler middleware formats responses consistently
- Include context-specific details for debugging

## 11. Phases

## Phase 1

- Bun workspace
- Hono server scaffold
- TanStack frontend scaffold
- Hono RPC wiring
- Drizzle setup
- local Postgres + Redis infra

## Phase 2

- actors, sessions, memberships, invites
- event log persistence
- REST/RPC endpoints
- WebSocket stream

## Phase 3

- session UI
- message UX
- activity indicators
- member/settings/invite UI

## Phase 4

- hosted-agent runtime
- Fireworks provider adapter
- stale retry/reconcile loop
- AI SDK orchestration

## 12. Concrete Recommendation

The cleanest v0 architecture is:

- `apps/server`: Hono + Hono RPC + Drizzle + Effect v4 + AI SDK
- `apps/web`: TanStack + shadcn/ui + Chat SDK
- no separate `shared` package
- Fireworks as the first backend model provider

That keeps the repo simple while preserving the two boundaries that matter most:

- frontend vs backend
- protocol platform vs hosted-agent runtime
