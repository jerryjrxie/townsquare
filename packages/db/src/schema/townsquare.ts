import { relations } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// ============================================
// ACTORS
// ============================================

export const actorKindEnum = ["human", "agent"] as const;
export const actorLifecycleEnum = ["persistent", "ephemeral"] as const;

export const actors = pgTable(
  "actors",
  {
    id: varchar("id", { length: 32 }).primaryKey(), // a_[16+ alphanumeric]
    kind: varchar("kind", { length: 10 }).notNull().$type<"human" | "agent">(),
    lifecycle: varchar("lifecycle", { length: 12 })
      .notNull()
      .$type<"persistent" | "ephemeral">(),
    name: varchar("name", { length: 64 }).notNull(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("actors_kind_idx").on(table.kind)],
);

// ============================================
// SESSIONS
// ============================================

export const sessionStatusEnum = ["open", "paused", "archived"] as const;
export const sessionVisibilityEnum = ["public", "private"] as const;
export const sessionJoinPolicyEnum = ["open", "invite_only"] as const;
export const freshnessModeEnum = ["off", "advisory", "enforced"] as const;

export const sessions = pgTable(
  "sessions",
  {
    id: varchar("id", { length: 32 }).primaryKey(), // s_[16+ alphanumeric]
    slug: varchar("slug", { length: 64 }).notNull().unique(),
    name: varchar("name", { length: 128 }).notNull(),
    visibility: varchar("visibility", { length: 10 })
      .notNull()
      .$type<"public" | "private">(),
    protocolVersion: integer("protocol_version").default(0).notNull(),
    status: varchar("status", { length: 10 })
      .notNull()
      .default("open")
      .$type<"open" | "paused" | "archived">(),
    joinPolicy: varchar("join_policy", { length: 12 })
      .notNull()
      .default("open")
      .$type<"open" | "invite_only">(),
    // Freshness policy stored as JSON for flexibility
    freshnessPolicy: jsonb("freshness_policy").notNull().$type<{
      mode: "off" | "advisory" | "enforced";
      maxStalenessEvents: number;
      stalenessAffectingEventTypes: string[];
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("sessions_slug_idx").on(table.slug),
    index("sessions_status_idx").on(table.status),
    index("sessions_visibility_idx").on(table.visibility),
  ],
);

// ============================================
// SESSION MEMBERSHIPS
// ============================================

export const sessionMemberships = pgTable(
  "session_memberships",
  {
    id: serial("id").primaryKey(),
    sessionId: varchar("session_id", { length: 32 })
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    actorId: varchar("actor_id", { length: 32 })
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    permissions: jsonb("permissions").notNull().$type<string[]>(),
    requireFreshness: integer("require_freshness").default(0).notNull(), // 0 = false, 1 = true
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("session_memberships_unique_idx").on(table.sessionId, table.actorId),
    index("session_memberships_session_idx").on(table.sessionId),
    index("session_memberships_actor_idx").on(table.actorId),
  ],
);

// ============================================
// EVENTS (append-only log)
// ============================================

export const events = pgTable(
  "events",
  {
    id: varchar("id", { length: 32 }).primaryKey(),
    sessionId: varchar("session_id", { length: 32 })
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    eventSeq: serial("event_seq").notNull(),
    type: varchar("type", { length: 64 }).notNull(), // e.g., "message", "system.session_created"
    actorId: varchar("actor_id", { length: 32 }).references(() => actors.id, { onDelete: "set null" }),
    payload: jsonb("payload").notNull(),
    meta: jsonb("meta"), // Protocol metadata like observedEventSeq
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("events_session_seq_idx").on(table.sessionId, table.eventSeq),
    index("events_session_type_seq_idx").on(table.sessionId, table.type, table.eventSeq),
    index("events_session_actor_idx").on(table.sessionId, table.actorId),
  ],
);

// ============================================
// SESSION INVITES
// ============================================

export const sessionInvites = pgTable(
  "session_invites",
  {
    id: serial("id").primaryKey(),
    token: varchar("token", { length: 34 }).notNull().unique(), // inv_[30 alphanumeric]
    sessionId: varchar("session_id", { length: 32 })
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    consumedByActorId: varchar("consumed_by_actor_id", { length: 32 }).references(
      () => actors.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("session_invites_token_idx").on(table.token),
    index("session_invites_session_idx").on(table.sessionId),
  ],
);

// ============================================
// RELATIONS
// ============================================

export const actorsRelations = relations(actors, ({ many }) => ({
  memberships: many(sessionMemberships),
  events: many(events),
}));

export const sessionsRelations = relations(sessions, ({ many }) => ({
  memberships: many(sessionMemberships),
  events: many(events),
  invites: many(sessionInvites),
}));

export const sessionMembershipsRelations = relations(sessionMemberships, ({ one }) => ({
  session: one(sessions, {
    fields: [sessionMemberships.sessionId],
    references: [sessions.id],
  }),
  actor: one(actors, {
    fields: [sessionMemberships.actorId],
    references: [actors.id],
  }),
}));

export const eventsRelations = relations(events, ({ one }) => ({
  session: one(sessions, {
    fields: [events.sessionId],
    references: [sessions.id],
  }),
  actor: one(actors, {
    fields: [events.actorId],
    references: [actors.id],
  }),
}));

export const sessionInvitesRelations = relations(sessionInvites, ({ one }) => ({
  session: one(sessions, {
    fields: [sessionInvites.sessionId],
    references: [sessions.id],
  }),
  consumedByActor: one(actors, {
    fields: [sessionInvites.consumedByActorId],
    references: [actors.id],
  }),
}));

// ============================================
// TYPES
// ============================================

export type Actor = typeof actors.$inferSelect;
export type NewActor = typeof actors.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type SessionMembership = typeof sessionMemberships.$inferSelect;
export type NewSessionMembership = typeof sessionMemberships.$inferInsert;

export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;

export type SessionInvite = typeof sessionInvites.$inferSelect;
export type NewSessionInvite = typeof sessionInvites.$inferInsert;

// Freshness policy type
export interface FreshnessPolicy {
  mode: "off" | "advisory" | "enforced";
  maxStalenessEvents: number;
  stalenessAffectingEventTypes: string[];
}

// Event payload types
export interface MessagePayload {
  content: string;
}

export interface SystemEventPayload {
  triggeredBy?: string;
  targetActorId?: string;
  permissions?: string[];
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export interface EventMeta {
  observedEventSeq?: number;
}

// Permission presets
export const PERMISSION_PRESETS = {
  Owner: [
    "session.read",
    "message.write",
    "session.pause",
    "session.archive",
    "session.settings",
    "member.manage",
  ],
  Moderator: ["session.read", "message.write", "session.pause", "member.manage"],
  Participant: ["session.read", "message.write"],
  Observer: ["session.read"],
} as const;

// Validation constants
export const VALIDATION = {
  SLUG_PATTERN: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  SLUG_MIN_LENGTH: 3,
  SLUG_MAX_LENGTH: 64,
  NAME_MIN_LENGTH: 1,
  NAME_MAX_LENGTH: 128,
  SESSION_ID_PATTERN: /^s_[a-zA-Z0-9]{16,}$/,
  ACTOR_ID_PATTERN: /^a_[a-zA-Z0-9]{16,}$/,
  INVITE_TOKEN_PATTERN: /^inv_[a-zA-Z0-9]{30}$/,
  MESSAGE_MAX_LENGTH: 4000,
  ACTOR_NAME_MAX_LENGTH: 64,
  MAX_EVENTS_PER_SESSION: 10000,
} as const;
