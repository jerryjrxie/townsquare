import { z } from "zod";
import {
  spawnAgent,
  stopAgentLoop,
  activeAgents,
  type AgentRole,
} from "./runtime";
import {
  getLatestEventSeq,
  getEventsAfter,
  createMessageEvent,
  updateSession,
} from "@my-better-t-app/db/queries/townsquare";

// ============================================
// Tool Definitions
// ============================================

export const toolDefinitions = {
  spawn_agent: {
    description: "Spawn a new AI agent to participate in the discussion",
    parameters: z.object({
      name: z.string().describe("Name for the agent (e.g., 'Analyst Alpha')"),
      role: z.enum(["debater", "observer"]).describe("Role of the agent"),
      personality: z
        .string()
        .describe(
          "Personality/system prompt for the agent (e.g., 'You are a skeptical analyst who questions assumptions')",
        ),
    }),
  },

  kill_agent: {
    description: "Remove an agent from the session",
    parameters: z.object({
      name: z.string().describe("Name of the agent to remove"),
    }),
  },

  pause_for_synthesis: {
    description: "Pause the session to allow for synthesis and summary",
    parameters: z.object({}),
  },

  resume_discussion: {
    description: "Resume the discussion after a pause",
    parameters: z.object({}),
  },

  end_debate: {
    description: "End the debate and archive the session",
    parameters: z.object({
      reason: z.string().describe("Reason for ending the debate"),
    }),
  },

  get_session_summary: {
    description: "Get a summary of the discussion so far",
    parameters: z.object({}),
  },
};

// ============================================
// Tool Implementations
// ============================================

export async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult> {
  switch (toolName) {
    case "spawn_agent":
      return spawnAgentTool(args as unknown as SpawnAgentArgs, context);
    case "kill_agent":
      return killAgentTool(args as unknown as KillAgentArgs, context);
    case "pause_for_synthesis":
      return pauseForSynthesisTool(context);
    case "resume_discussion":
      return resumeDiscussionTool(context);
    case "end_debate":
      return endDebateTool(args as unknown as EndDebateArgs, context);
    case "get_session_summary":
      return getSessionSummaryTool(context);
    default:
      return { success: false, error: `Unknown tool: ${toolName}` };
  }
}

interface ToolContext {
  sessionId: string;
  moderatorActorId: string;
}

interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

// Tool argument types
interface SpawnAgentArgs {
  name: string;
  role: AgentRole;
  personality: string;
}

interface KillAgentArgs {
  name: string;
}

interface EndDebateArgs {
  reason: string;
}

// ============================================
// Individual Tool Implementations
// ============================================

async function spawnAgentTool(args: SpawnAgentArgs, ctx: ToolContext): Promise<ToolResult> {
  try {
    // Check if agent with this name already exists in the session
    const existing = Array.from(activeAgents.values()).find(
      (runtime) =>
        runtime.sessionId === ctx.sessionId && runtime.actor.name === args.name,
    );

    if (existing) {
      return {
        success: false,
        error: `Agent "${args.name}" already exists in this session`,
      };
    }

    // Create the agent
    const { actor } = await spawnAgent(
      ctx.sessionId,
      {
        name: args.name,
        role: args.role,
        systemPrompt: `${args.personality}\n\nYou are participating in a moderated discussion. Listen to other participants and respond thoughtfully when you have something valuable to add. Don't interrupt unnecessarily.`,
      },
      ctx.moderatorActorId,
    );

    // Start the agent's event loop
    const { startDebaterAgentLoop } = await import("./runtime");
    await startDebaterAgentLoop(actor.id);

    return {
      success: true,
      data: {
        actorId: actor.id,
        name: actor.name,
        role: args.role,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function killAgentTool(args: KillAgentArgs, ctx: ToolContext): Promise<ToolResult> {
  try {
    // Find the agent by name in this session
    type RuntimeEntry = [string, { sessionId: string; actor: { name: string } }];
    const runtime = Array.from(activeAgents.entries()).find(
      ([, r]: RuntimeEntry) => r.sessionId === ctx.sessionId && r.actor.name === args.name,
    );

    if (!runtime) {
      return {
        success: false,
        error: `Agent "${args.name}" not found in this session`,
      };
    }

    const [actorId] = runtime;
    stopAgentLoop(actorId);

    return {
      success: true,
      data: { name: args.name, actorId },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function pauseForSynthesisTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    await updateSession(ctx.sessionId, { status: "paused" }, ctx.moderatorActorId);
    return {
      success: true,
      data: { status: "paused" },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function resumeDiscussionTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    await updateSession(ctx.sessionId, { status: "open" }, ctx.moderatorActorId);
    return {
      success: true,
      data: { status: "open" },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function endDebateTool(args: EndDebateArgs, ctx: ToolContext): Promise<ToolResult> {
  try {
    // Stop all agents in this session
    const { stopAllAgents } = await import("./runtime");
    stopAllAgents(ctx.sessionId);

    // Archive the session
    await updateSession(ctx.sessionId, { status: "archived" }, ctx.moderatorActorId);

    // Post a closing message
    await createMessageEvent(
      ctx.sessionId,
      ctx.moderatorActorId,
      `This debate has concluded. Reason: ${args.reason}`,
    );

    return {
      success: true,
      data: { reason: args.reason },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function getSessionSummaryTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    // Get recent messages
    const latestSeq = await getLatestEventSeq(ctx.sessionId);
    const { events } = await getEventsAfter(ctx.sessionId, Math.max(0, latestSeq - 50), 50);

    const messageEvents = events.filter((e) => e.type === "message");

    return {
      success: true,
      data: {
        totalMessages: messageEvents.length,
        recentMessages: messageEvents.slice(-10).map((e) => ({
          actorId: e.actorId,
          content: (e.payload as { content?: string }).content,
          createdAt: e.createdAt,
        })),
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
