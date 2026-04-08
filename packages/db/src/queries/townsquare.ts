import { eq, and, gt, sql } from "drizzle-orm";
import { db } from "../index";
import {
  actors,
  sessions,
  sessionMemberships,
  events,
  sessionInvites,
  type Actor,
  type NewActor,
  type Session,
  type NewSession,
  type SessionMembership,
  type Event,
  type NewEvent,
  type SessionInvite,
  PERMISSION_PRESETS,
} from "../schema/townsquare";
import { generateActorId, generateSessionId, generateEventId, generateInviteToken } from "../utils/id";

// ============================================
// ACTORS
// ============================================

export async function createActor(data: Omit<NewActor, "id">): Promise<Actor> {
  const id = generateActorId();
  const [actor] = await db
    .insert(actors)
    .values({
      id,
      ...data,
    })
    .returning();
  return actor!;
}

export async function getActorById(id: string): Promise<Actor | undefined> {
  const [actor] = await db.select().from(actors).where(eq(actors.id, id));
  return actor;
}

export async function getActorSessions(actorId: string) {
  const results = await db
    .select({
      sessionId: sessions.id,
      slug: sessions.slug,
      name: sessions.name,
      permissions: sessionMemberships.permissions,
      status: sessions.status,
      visibility: sessions.visibility,
    })
    .from(sessionMemberships)
    .innerJoin(sessions, eq(sessionMemberships.sessionId, sessions.id))
    .where(eq(sessionMemberships.actorId, actorId));

  return results;
}

// ============================================
// SESSIONS
// ============================================

export async function createSession(
  data: Omit<NewSession, "id" | "createdAt" | "updatedAt">,
  creatorActorId: string,
): Promise<Session> {
  const id = generateSessionId();

  const [session] = await db
    .insert(sessions)
    .values({
      id,
      ...data,
    })
    .returning();

  // Create creator membership with Owner permissions
  await db.insert(sessionMemberships).values({
    sessionId: id,
    actorId: creatorActorId,
    permissions: [...PERMISSION_PRESETS.Owner],
    requireFreshness: 0,
  });

  // Emit system.session_created event
  await createSystemEvent(id, "system.session_created", {
    triggeredBy: creatorActorId,
  });

  return session!;
}

export async function getSessionById(id: string): Promise<Session | undefined> {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, id));
  return session;
}

export async function getSessionBySlug(slug: string): Promise<Session | undefined> {
  const [session] = await db.select().from(sessions).where(eq(sessions.slug, slug));
  return session;
}

export async function updateSession(
  id: string,
  data: Partial<Omit<NewSession, "id" | "createdAt">>,
  triggeredBy: string,
): Promise<Session | undefined> {
  const [existing] = await db.select().from(sessions).where(eq(sessions.id, id));
  if (!existing) return undefined;

  const [updated] = await db
    .update(sessions)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(eq(sessions.id, id))
    .returning();

  // Emit appropriate system events based on changes
  if (data.status && data.status !== existing.status) {
    const eventType =
      data.status === "paused"
        ? "system.session_paused"
        : data.status === "open" && existing.status === "paused"
          ? "system.session_unpaused"
          : data.status === "archived"
            ? "system.session_archived"
            : null;

    if (eventType) {
      await createSystemEvent(id, eventType, { triggeredBy });
    }
  }

  // Check for settings changes
  const settingsFields = ["name", "joinPolicy", "visibility", "freshnessPolicy"] as const;
  const changes: Record<string, { from: unknown; to: unknown }> = {};

  for (const field of settingsFields) {
    if (data[field] !== undefined && data[field] !== existing[field]) {
      changes[field] = {
        from: existing[field],
        to: data[field],
      };
    }
  }

  if (Object.keys(changes).length > 0) {
    await createSystemEvent(id, "system.session_settings_changed", {
      triggeredBy,
      changes,
    });
  }

  return updated;
}

// ============================================
// SESSION MEMBERSHIPS
// ============================================

export async function getSessionMemberships(sessionId: string) {
  return db
    .select({
      actorId: sessionMemberships.actorId,
      permissions: sessionMemberships.permissions,
      requireFreshness: sessionMemberships.requireFreshness,
      joinedAt: sessionMemberships.joinedAt,
      actorName: actors.name,
      actorKind: actors.kind,
    })
    .from(sessionMemberships)
    .innerJoin(actors, eq(sessionMemberships.actorId, actors.id))
    .where(eq(sessionMemberships.sessionId, sessionId));
}

export async function getMembership(
  sessionId: string,
  actorId: string,
): Promise<SessionMembership | undefined> {
  const [membership] = await db
    .select()
    .from(sessionMemberships)
    .where(and(eq(sessionMemberships.sessionId, sessionId), eq(sessionMemberships.actorId, actorId)));
  return membership;
}

export async function addSessionMember(
  sessionId: string,
  actorId: string,
  permissions: string[],
  triggeredBy: string,
): Promise<SessionMembership> {
  const [membership] = await db
    .insert(sessionMemberships)
    .values({
      sessionId,
      actorId,
      permissions: [...permissions],
      requireFreshness: 0,
    })
    .returning();

  await createSystemEvent(sessionId, "system.member_joined", {
    triggeredBy,
    targetActorId: actorId,
    permissions: [...permissions],
  });

  return membership!;
}

export async function updateMembershipPermissions(
  sessionId: string,
  actorId: string,
  permissions: string[],
  triggeredBy: string,
): Promise<SessionMembership | undefined> {
  const [updated] = await db
    .update(sessionMemberships)
    .set({ permissions: [...permissions] })
    .where(and(eq(sessionMemberships.sessionId, sessionId), eq(sessionMemberships.actorId, actorId)))
    .returning();

  if (updated) {
    await createSystemEvent(sessionId, "system.member_permissions_changed", {
      triggeredBy,
      targetActorId: actorId,
      permissions: [...permissions],
    });
  }

  return updated;
}

// ============================================
// EVENTS
// ============================================

export async function createEvent(data: Omit<NewEvent, "id">): Promise<Event> {
  const id = generateEventId();
  const [event] = await db
    .insert(events)
    .values({
      id,
      ...data,
    })
    .returning();
  return event!;
}

export async function createSystemEvent(
  sessionId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<Event> {
  return createEvent({
    sessionId,
    type,
    payload,
    actorId: null,
  });
}

export async function createMessageEvent(
  sessionId: string,
  actorId: string,
  content: string,
  meta?: { observedEventSeq?: number },
): Promise<Event> {
  return createEvent({
    sessionId,
    actorId,
    type: "message",
    payload: { content },
    meta: meta || {},
  });
}

export async function getEvents(
  sessionId: string,
  options: { after?: number; limit: number } = { limit: 100 },
) {
  const results = await db
    .select()
    .from(events)
    .where(eq(events.sessionId, sessionId))
    .orderBy(events.eventSeq)
    .limit(options.limit + 1);

  const hasMore = results.length > options.limit;
  const events_ = hasMore ? results.slice(0, options.limit) : results;

  return {
    events: events_,
    hasMore,
  };
}

export async function getEventsAfter(sessionId: string, afterSeq: number, limit: number) {
  const results = await db
    .select()
    .from(events)
    .where(and(eq(events.sessionId, sessionId), gt(events.eventSeq, afterSeq)))
    .orderBy(events.eventSeq)
    .limit(limit + 1);

  const hasMore = results.length > limit;
  const events_ = hasMore ? results.slice(0, limit) : results;

  return {
    events: events_,
    hasMore,
  };
}

export async function getLatestEventSeq(sessionId: string): Promise<number> {
  const [result] = await db
    .select({ maxSeq: events.eventSeq })
    .from(events)
    .where(eq(events.sessionId, sessionId))
    .orderBy(sql`${events.eventSeq} desc`)
    .limit(1);

  return result?.maxSeq ?? 0;
}

export async function getEventCount(sessionId: string): Promise<number> {
  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(events)
    .where(eq(events.sessionId, sessionId));

  return result?.count ?? 0;
}

// ============================================
// INVITES
// ============================================

export async function createInvite(sessionId: string, expiresDays: number = 7): Promise<SessionInvite> {
  const token = generateInviteToken();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + expiresDays);

  const [invite] = await db
    .insert(sessionInvites)
    .values({
      token,
      sessionId,
      expiresAt,
    })
    .returning();

  return invite!;
}

export async function getInviteByToken(token: string): Promise<SessionInvite | undefined> {
  const [invite] = await db.select().from(sessionInvites).where(eq(sessionInvites.token, token));
  return invite;
}

export async function getSessionInvites(sessionId: string): Promise<SessionInvite[]> {
  return db.select().from(sessionInvites).where(eq(sessionInvites.sessionId, sessionId));
}

export async function consumeInvite(
  token: string,
  actorId: string,
): Promise<SessionInvite | undefined> {
  const [updated] = await db
    .update(sessionInvites)
    .set({
      consumedAt: new Date(),
      consumedByActorId: actorId,
    })
    .where(eq(sessionInvites.token, token))
    .returning();
  return updated;
}

export async function deleteInvite(token: string): Promise<boolean> {
  const result = await db.delete(sessionInvites).where(eq(sessionInvites.token, token));
  return (result.rowCount ?? 0) > 0;
}

// ============================================
// JOIN FLOW
// ============================================

export async function joinSession(
  sessionId: string,
  actorId: string,
  triggeredBy: string,
  permissions: string[] = [...PERMISSION_PRESETS.Participant],
): Promise<SessionMembership> {
  const existing = await getMembership(sessionId, actorId);
  if (existing) {
    throw new Error("ALREADY_MEMBER");
  }

  return addSessionMember(sessionId, actorId, permissions, triggeredBy);
}

export async function joinWithEphemeralActor(
  sessionId: string,
  actorData: { name: string; kind: "human" | "agent"; metadata?: Record<string, unknown> },
  triggeredBy: string,
): Promise<{ actor: Actor; membership: SessionMembership }> {
  const actor = await createActor({
    ...actorData,
    lifecycle: "ephemeral",
  });

  const membership = await joinSession(sessionId, actor.id, triggeredBy);

  return { actor, membership };
}

// Re-export types and constants for consumers
export type { Actor, NewActor, Session, NewSession, SessionMembership, Event, NewEvent, SessionInvite };
export { PERMISSION_PRESETS } from "../schema/townsquare";
