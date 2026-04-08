import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { validateActorName, validateSessionName, validateSlug, validateMessageContent } from "@my-better-t-app/db/utils/validation";
import {
  createActor,
  getActorById,
  getActorSessions,
  createSession,
  getSessionById,
  getSessionBySlug,
  updateSession,
  getSessionMemberships,
  getMembership,
  addSessionMember,
  updateMembershipPermissions,
  createMessageEvent,
  getEventsAfter,
  getLatestEventSeq,
  getEventCount,
  createInvite,
  getInviteByToken,
  getSessionInvites,
  consumeInvite,
  deleteInvite,
  joinSession,
  joinWithEphemeralActor,
} from "@my-better-t-app/db/queries/townsquare";
import { PERMISSION_PRESETS, type FreshnessPolicy } from "@my-better-t-app/db/schema/townsquare";
import { o } from "../index";

// ============================================
// ZOD SCHEMAS
// ============================================

const actorIdSchema = z.string().regex(/^a_[a-zA-Z0-9]{16,}$/);
const sessionIdSchema = z.string().regex(/^s_[a-zA-Z0-9]{16,}$/);
const inviteTokenSchema = z.string().regex(/^inv_[a-zA-Z0-9]{30}$/);

const actorKindSchema = z.enum(["human", "agent"]);
const actorLifecycleSchema = z.enum(["persistent", "ephemeral"]);
const sessionStatusSchema = z.enum(["open", "paused", "archived"]);
const sessionVisibilitySchema = z.enum(["public", "private"]);
const sessionJoinPolicySchema = z.enum(["open", "invite_only"]);
const freshnessModeSchema = z.enum(["off", "advisory", "enforced"]);

const freshnessPolicySchema = z.object({
  mode: freshnessModeSchema,
  maxStalenessEvents: z.number().int().min(0),
  stalenessAffectingEventTypes: z.array(z.string()),
});

// ============================================
// HELPER FUNCTIONS
// ============================================

function checkPermission(membership: { permissions: string[] } | undefined, permission: string): boolean {
  return membership?.permissions.includes(permission) ?? false;
}

async function requirePermission(
  sessionId: string,
  actorId: string,
  permission: string,
): Promise<{ permissions: string[]; requireFreshness: boolean }> {
  const membership = await getMembership(sessionId, actorId);
  if (!membership) {
    throw new ORPCError("MEMBERSHIP_NOT_FOUND", {
      message: "Actor is not a member of this session",
      data: { actorId, sessionId },
    });
  }
  if (!checkPermission(membership, permission)) {
    throw new ORPCError("PERMISSION_DENIED", {
      message: `Missing required permission: ${permission}`,
      data: { required: permission, actorId },
    });
  }
  return { permissions: membership.permissions, requireFreshness: membership.requireFreshness === 1 };
}

async function requireSessionAccess(sessionId: string, actorId: string) {
  const session = await getSessionById(sessionId);
  if (!session) {
    throw new ORPCError("NOT_FOUND", { message: "Session not found" });
  }

  // Public sessions are readable by anyone
  if (session.visibility === "public") {
    return { session, canRead: true };
  }

  // Private sessions require membership
  const membership = await getMembership(sessionId, actorId);
  if (!membership) {
    throw new ORPCError("MEMBERSHIP_NOT_FOUND", {
      message: "Actor is not a member of this private session",
      data: { actorId, sessionId },
    });
  }

  return { session, canRead: true, membership };
}

async function checkFreshness(
  sessionId: string,
  observedEventSeq: number | undefined,
  freshnessPolicy: FreshnessPolicy,
  requireFreshness: boolean,
): Promise<{ valid: boolean; error?: { code: string; data: Record<string, unknown> } }> {
  if (freshnessPolicy.mode === "off") {
    return { valid: true };
  }

  if (freshnessPolicy.mode === "advisory") {
    return { valid: true };
  }

  // Enforced mode
  if (!requireFreshness) {
    return { valid: true };
  }

  if (observedEventSeq === undefined) {
    return {
      valid: false,
      error: {
        code: "STALE_MESSAGE",
        data: {
          error: "STALE_MESSAGE",
          message: "observedEventSeq is required for actors with freshness enforcement",
          maxAllowed: freshnessPolicy.maxStalenessEvents,
        },
      },
    };
  }

  const currentEventSeq = await getLatestEventSeq(sessionId);

  if (observedEventSeq > currentEventSeq) {
    return {
      valid: false,
      error: {
        code: "INVALID_OBSERVED_SEQ",
        data: {
          error: "INVALID_OBSERVED_SEQ",
          observedEventSeq,
          currentEventSeq,
        },
      },
    };
  }

  // Calculate staleness
  const stalenessEvents = await getEventsAfter(sessionId, observedEventSeq, freshnessPolicy.maxStalenessEvents + 1);
  const stalenessCount = stalenessEvents.events.filter((e) =>
    freshnessPolicy.stalenessAffectingEventTypes.includes(e.type),
  ).length;

  if (stalenessCount > freshnessPolicy.maxStalenessEvents) {
    return {
      valid: false,
      error: {
        code: "STALE_MESSAGE",
        data: {
          error: "STALE_MESSAGE",
          observedEventSeq,
          currentEventSeq,
          stalenessCount,
          maxAllowed: freshnessPolicy.maxStalenessEvents,
        },
      },
    };
  }

  return { valid: true };
}

// ============================================
// ROUTER
// ============================================

export const townsquareRouter = {
  // ============================================
  // ACTORS
  // ============================================

  createActor: o
    .input(
      z.object({
        kind: actorKindSchema,
        lifecycle: actorLifecycleSchema,
        name: z.string(),
        metadata: z.record(z.string(), z.any()).nullable().default(null),
      }),
    )
    .handler(async ({ input }) => {
      const nameValidation = validateActorName(input.name);
      if (!nameValidation.valid) {
        throw new ORPCError("VALIDATION_ERROR", {
          message: nameValidation.error,
          data: { field: "name" },
        });
      }

      const actor = await createActor({
        kind: input.kind,
        lifecycle: input.lifecycle,
        name: input.name,
        metadata: input.metadata ?? {},
      });

      return actor;
    }),

  getActor: o
    .input(z.object({ actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      const actor = await getActorById(input.actorId);
      if (!actor) {
        throw new ORPCError("NOT_FOUND", { message: "Actor not found" });
      }
      return actor;
    }),

  getActorSessions: o
    .input(z.object({ actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      return getActorSessions(input.actorId);
    }),

  // ============================================
  // SESSIONS
  // ============================================

  createSession: o
    .input(
      z.object({
        name: z.string(),
        slug: z.string(),
        visibility: sessionVisibilitySchema,
        joinPolicy: sessionJoinPolicySchema,
        freshnessPolicy: freshnessPolicySchema.default({
          mode: "advisory",
          maxStalenessEvents: 3,
          stalenessAffectingEventTypes: ["message"],
        }),
        creatorActorId: actorIdSchema,
      }),
    )
    .handler(async ({ input }) => {
      // Validate inputs
      const slugValidation = validateSlug(input.slug);
      if (!slugValidation.valid) {
        throw new ORPCError("VALIDATION_ERROR", {
          message: slugValidation.error,
          data: { field: "slug" },
        });
      }

      const nameValidation = validateSessionName(input.name);
      if (!nameValidation.valid) {
        throw new ORPCError("VALIDATION_ERROR", {
          message: nameValidation.error,
          data: { field: "name" },
        });
      }

      // Check if slug is taken
      const existing = await getSessionBySlug(input.slug);
      if (existing) {
        throw new ORPCError("SLUG_TAKEN", {
          message: "Session slug already exists",
          data: { slug: input.slug },
        });
      }

      // Verify creator actor exists
      const creator = await getActorById(input.creatorActorId);
      if (!creator) {
        throw new ORPCError("NOT_FOUND", {
          message: "Creator actor not found",
          data: { actorId: input.creatorActorId },
        });
      }

      const session = await createSession(
        {
          slug: input.slug,
          name: input.name,
          visibility: input.visibility,
          status: "open",
          joinPolicy: input.joinPolicy,
          freshnessPolicy: input.freshnessPolicy,
          protocolVersion: 0,
        },
        input.creatorActorId,
      );

      return session;
    }),

  getSession: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      const { session } = await requireSessionAccess(input.sessionId, input.actorId);
      return session;
    }),

  getSessionBySlug: o
    .input(z.object({ slug: z.string(), actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      const session = await getSessionBySlug(input.slug);
      if (!session) {
        throw new ORPCError("NOT_FOUND", { message: "Session not found" });
      }

      // Check access for private sessions
      if (session.visibility === "private") {
        const membership = await getMembership(session.id, input.actorId);
        if (!membership) {
          throw new ORPCError("MEMBERSHIP_NOT_FOUND", {
            message: "Actor is not a member of this private session",
          });
        }
      }

      return session;
    }),

  updateSession: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema,
        name: z.string().optional(),
        visibility: sessionVisibilitySchema.optional(),
        status: sessionStatusSchema.optional(),
        joinPolicy: sessionJoinPolicySchema.optional(),
        freshnessPolicy: freshnessPolicySchema.optional(),
      }),
    )
    .handler(async ({ input }) => {
      const { sessionId, actorId, ...updates } = input;
      const session = await getSessionById(sessionId);
      if (!session) {
        throw new ORPCError("NOT_FOUND", { message: "Session not found" });
      }

      // Determine required permissions based on changes
      const requiredPermissions: string[] = [];

      if (updates.status !== undefined) {
        if (updates.status === "archived") {
          requiredPermissions.push("session.archive");
        } else if (updates.status === "paused" || (updates.status === "open" && session.status === "paused")) {
          requiredPermissions.push("session.pause");
        }
      }

      const settingsFields = ["name", "visibility", "joinPolicy", "freshnessPolicy"] as const;
      for (const field of settingsFields) {
        if (updates[field] !== undefined) {
          requiredPermissions.push("session.settings");
          break;
        }
      }

      // Check all required permissions
      const membership = await getMembership(sessionId, actorId);
      for (const permission of requiredPermissions) {
        if (!checkPermission(membership, permission)) {
          throw new ORPCError("PERMISSION_DENIED", {
            message: `Missing required permission: ${permission}`,
            data: { required: permission, actorId },
          });
        }
      }

      const updated = await updateSession(sessionId, updates, actorId);
      return updated;
    }),

  // ============================================
  // MEMBERSHIPS
  // ============================================

  getMembers: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "session.read");
      return getSessionMemberships(input.sessionId);
    }),

  addMember: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema, // Actor performing the action
        targetActorId: actorIdSchema, // Actor being added
        permissions: z.array(z.string()),
        preset: z.enum(["Owner", "Moderator", "Participant", "Observer"]).optional(),
      }),
    )
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "member.manage");

      const permissions = input.preset
        ? [...PERMISSION_PRESETS[input.preset]]
        : input.permissions;

      const membership = await addSessionMember(
        input.sessionId,
        input.targetActorId,
        permissions,
        input.actorId,
      );

      return membership;
    }),

  updateMemberPermissions: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema, // Actor performing the action
        targetActorId: actorIdSchema, // Actor being modified
        permissions: z.array(z.string()),
      }),
    )
    .handler(async ({ input }) => {
      // Cannot modify own permissions (no self-escalation)
      if (input.actorId === input.targetActorId) {
        throw new ORPCError("PERMISSION_DENIED", {
          message: "Cannot modify your own permissions",
        });
      }

      await requirePermission(input.sessionId, input.actorId, "member.manage");

      const updated = await updateMembershipPermissions(
        input.sessionId,
        input.targetActorId,
        input.permissions,
        input.actorId,
      );

      if (!updated) {
        throw new ORPCError("NOT_FOUND", { message: "Membership not found" });
      }

      return updated;
    }),

  // ============================================
  // MESSAGES
  // ============================================

  postMessage: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema,
        content: z.string(),
        meta: z
          .object({
            observedEventSeq: z.number().int().optional(),
          })
          .optional(),
      }),
    )
    .handler(async ({ input }) => {
      const { sessionId, actorId, content, meta } = input;

      // Check permission
      const membership = await requirePermission(sessionId, actorId, "message.write");

      // Get session for freshness policy
      const session = await getSessionById(sessionId);
      if (!session) {
        throw new ORPCError("NOT_FOUND", { message: "Session not found" });
      }

      // Check if session is paused
      if (session.status === "paused") {
        // Only actors with session.pause can post when paused
        if (!checkPermission(await getMembership(sessionId, actorId), "session.pause")) {
          throw new ORPCError("PERMISSION_DENIED", {
            message: "Session is paused. Only moderators can post.",
          });
        }
      }

      // Check if session is archived
      if (session.status === "archived") {
        throw new ORPCError("PERMISSION_DENIED", {
          message: "Session is archived. No new messages allowed.",
        });
      }

      // Check event cap
      const eventCount = await getEventCount(sessionId);
      if (eventCount >= 10000) {
        throw new ORPCError("SESSION_FULL", {
          message: "Session has reached the maximum event limit",
          data: { eventCount, maxEvents: 10000 },
        });
      }

      // Validate message content
      const contentValidation = validateMessageContent(content);
      if (!contentValidation.valid) {
        throw new ORPCError("VALIDATION_ERROR", {
          message: contentValidation.error,
          data: { field: "content" },
        });
      }

      // Check freshness if required
      const freshnessCheck = await checkFreshness(
        sessionId,
        meta?.observedEventSeq,
        session.freshnessPolicy,
        membership.requireFreshness,
      );

      if (!freshnessCheck.valid) {
        throw new ORPCError(freshnessCheck.error!.code, freshnessCheck.error!.data);
      }

      const event = await createMessageEvent(sessionId, actorId, content, meta);
      return event;
    }),

  // ============================================
  // EVENTS
  // ============================================

  getEvents: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema,
        after: z.number().int().optional(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "session.read");

      const result = await getEventsAfter(
        input.sessionId,
        input.after ?? 0,
        input.limit,
      );

      return result;
    }),

  getLatestEventSeq: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "session.read");
      const seq = await getLatestEventSeq(input.sessionId);
      return { eventSeq: seq };
    }),

  // ============================================
  // INVITES
  // ============================================

  createInvite: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "member.manage");
      const invite = await createInvite(input.sessionId);
      return invite;
    }),

  getInvites: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "member.manage");
      return getSessionInvites(input.sessionId);
    }),

  deleteInvite: o
    .input(z.object({ sessionId: sessionIdSchema, token: inviteTokenSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "member.manage");

      const invite = await getInviteByToken(input.token);
      if (!invite || invite.sessionId !== input.sessionId) {
        throw new ORPCError("NOT_FOUND", { message: "Invite not found" });
      }

      await deleteInvite(input.token);
      return { success: true };
    }),

  // ============================================
  // JOIN
  // ============================================

  joinSession: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema,
        inviteToken: inviteTokenSchema.optional(),
        ephemeral: z.boolean().optional(),
        ephemeralName: z.string().optional(),
        ephemeralKind: actorKindSchema.optional(),
      }),
    )
    .handler(async ({ input }) => {
      const session = await getSessionById(input.sessionId);
      if (!session) {
        throw new ORPCError("NOT_FOUND", { message: "Session not found" });
      }

      // Check join policy
      if (session.joinPolicy === "invite_only") {
        if (!input.inviteToken) {
          throw new ORPCError("PERMISSION_DENIED", {
            message: "Invite token required for invite-only session",
          });
        }

        const invite = await getInviteByToken(input.inviteToken);
        if (!invite || invite.sessionId !== input.sessionId) {
          throw new ORPCError("INVITE_EXPIRED", {
            message: "Invalid or expired invite token",
            data: { token: input.inviteToken },
          });
        }

        if (invite.consumedAt) {
          throw new ORPCError("INVITE_EXPIRED", {
            message: "Invite token has already been used",
            data: { token: input.inviteToken },
          });
        }

        if (new Date() > invite.expiresAt) {
          throw new ORPCError("INVITE_EXPIRED", {
            message: "Invite token has expired",
            data: { token: input.inviteToken },
          });
        }
      }

      // Handle ephemeral actor creation
      if (input.ephemeral) {
        if (!input.ephemeralName || !input.ephemeralKind) {
          throw new ORPCError("VALIDATION_ERROR", {
            message: "ephemeralName and ephemeralKind required for ephemeral actor",
          });
        }

        const { actor, membership } = await joinWithEphemeralActor(
          input.sessionId,
          {
            name: input.ephemeralName,
            kind: input.ephemeralKind,
          },
          input.actorId, // Use the passed actorId as the triggerer
        );

        // Consume invite if used
        if (input.inviteToken) {
          await consumeInvite(input.inviteToken, actor.id);
        }

        return { actor, membership };
      }

      // Regular join with existing actor
      const existingMembership = await getMembership(input.sessionId, input.actorId);
      if (existingMembership) {
        throw new ORPCError("ALREADY_MEMBER", {
          message: "Actor is already a member of this session",
          data: { actorId: input.actorId },
        });
      }

      const membership = await joinSession(input.sessionId, input.actorId, input.actorId);

      // Consume invite if used
      if (input.inviteToken) {
        await consumeInvite(input.inviteToken, input.actorId);
      }

      return { membership };
    }),

  // ============================================
  // MODERATED DEBATE
  // ============================================

  startModeratedDebate: o
    .input(
      z.object({
        sessionId: sessionIdSchema,
        actorId: actorIdSchema,
        topic: z.string().min(1).max(500),
      }),
    )
    .handler(async ({ input }) => {
      const { sessionId, actorId, topic } = input;

      // Require moderation permissions
      await requirePermission(sessionId, actorId, "session.pause");

      const session = await getSessionById(sessionId);
      if (!session) {
        throw new ORPCError("NOT_FOUND", { message: "Session not found" });
      }

      if (session.status !== "open") {
        throw new ORPCError("SESSION_NOT_OPEN", {
          message: "Session must be open to start a moderated debate",
        });
      }

      // Import and use the agent runtime
      const { setupModeratedDebate } = await import("../index");

      try {
        const { moderator } = await setupModeratedDebate(sessionId, topic, actorId);

        return {
          success: true,
          moderator: {
            id: moderator.id,
            name: moderator.name,
          },
          message: `Moderated debate started on topic: "${topic}". The moderator will now set up debaters and manage the discussion.`,
        };
      } catch (error) {
        throw new ORPCError("AGENT_SETUP_FAILED", {
          message: error instanceof Error ? error.message : "Failed to setup debate",
        });
      }
    }),

  getActiveAgents: o
    .input(z.object({ sessionId: sessionIdSchema, actorId: actorIdSchema }))
    .handler(async ({ input }) => {
      await requirePermission(input.sessionId, input.actorId, "session.read");

      const { activeAgents } = await import("../index");

      const agents = Array.from(activeAgents.values())
        .filter((runtime) => runtime.sessionId === input.sessionId)
        .map((runtime) => ({
          id: runtime.actor.id,
          name: runtime.actor.name,
          isRunning: runtime.isRunning,
          lastEventSeq: runtime.lastEventSeq,
        }));

      return { agents };
    }),
};

// Type export for client
export type TownsquareRouter = typeof townsquareRouter;
