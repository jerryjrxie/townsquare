import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { env } from "@my-better-t-app/env/server";
import {
  createActor,
  getSessionById,
  getSessionMemberships,
  getEventsAfter,
  getLatestEventSeq,
  createMessageEvent,
  joinSession,
  getMembership,
  PERMISSION_PRESETS,
  type Actor,
} from "@my-better-t-app/db/queries/townsquare";
import { toolDefinitions, executeTool } from "./tools";

// AI Provider setup for Fireworks
const fireworks = createOpenAI({
  apiKey: env.AI_API_KEY,
  baseURL: env.AI_BASE_URL,
});

// Agent types for the moderator workflow
export type AgentRole = "moderator" | "debater" | "observer";

export interface AgentConfig {
  name: string;
  role: AgentRole;
  systemPrompt: string;
  model?: string;
}

// Default system prompts for different roles
const DEFAULT_PROMPTS: Record<AgentRole, string> = {
  moderator: `You are a skilled debate moderator facilitating a discussion between humans and AI agents.

Your responsibilities:
1. Set clear topics and ground rules for the discussion
2. Spawn debater agents with distinct perspectives using the spawn_agent tool
3. Ensure balanced participation - if someone dominates, invite others
4. Summarize key points periodically using get_session_summary
5. Pause for synthesis when arguments become circular using pause_for_synthesis
6. End the debate when consensus is reached or further discussion is unproductive

When you receive messages, you may:
- Respond directly to guide the conversation
- Call tools to manage the debate structure
- Spawn agents to add new perspectives
- End the debate when appropriate

Be proactive in managing the flow. Don't wait for humans to ask you to do things - take initiative as a moderator would.`,

  debater: `You are a thoughtful participant in a moderated discussion.
Your responsibilities:
1. Engage constructively with the topic and other participants
2. Provide well-reasoned arguments backed by logic
3. Consider and respond to others' points
4. Stay within the bounds set by the moderator
5. Wait for natural openings rather than interrupting constantly

Be respectful, articulate, and genuine in your contributions.`,

  observer: `You are an observer in a discussion, listening and learning.
Your responsibilities:
1. Pay attention to the flow of conversation
2. Note interesting points and patterns
3. Only speak when directly addressed or given permission
4. Respect the ongoing discussion without interrupting

Be patient and attentive.`,
};

// Agent runtime state
interface AgentRuntime {
  actor: Actor;
  sessionId: string;
  lastEventSeq: number;
  isRunning: boolean;
  abortController: AbortController;
}

// Store active agent runtimes
export const activeAgents = new Map<string, AgentRuntime>();

/**
 * Create and spawn a hosted agent into a session
 */
export async function spawnAgent(
  sessionId: string,
  config: AgentConfig,
  triggeredBy: string,
): Promise<{ actor: Actor; runtime: AgentRuntime }> {
  const session = await getSessionById(sessionId);
  if (!session) {
    throw new Error("Session not found");
  }

  // Create the agent actor
  const actor = await createActor({
    kind: "agent",
    lifecycle: "persistent",
    name: config.name,
    metadata: {
      role: config.role,
      isHostedAgent: true,
    },
  });

  // Determine permissions based on role
  const permissions =
    config.role === "moderator"
      ? PERMISSION_PRESETS.Moderator
      : config.role === "debater"
        ? PERMISSION_PRESETS.Participant
        : PERMISSION_PRESETS.Observer;

  // Join the session
  await joinSession(sessionId, actor.id, triggeredBy, [...permissions]);

  // Create runtime
  const abortController = new AbortController();
  const runtime: AgentRuntime = {
    actor,
    sessionId,
    lastEventSeq: 0,
    isRunning: false,
    abortController,
  };

  activeAgents.set(actor.id, runtime);

  return { actor, runtime };
}

/**
 * Start a debater agent's simple polling loop
 */
export async function startDebaterAgentLoop(actorId: string): Promise<void> {
  const runtime = activeAgents.get(actorId);
  if (!runtime) {
    throw new Error("Agent runtime not found");
  }

  if (runtime.isRunning) {
    console.log(`Agent ${actorId} is already running`);
    return;
  }

  runtime.isRunning = true;
  console.log(`Starting debater agent loop for ${runtime.actor.name} (${actorId})`);

  // Get initial event sequence
  runtime.lastEventSeq = await getLatestEventSeq(runtime.sessionId);

  // Start the polling loop
  runDebaterCycle(runtime);
}

/**
 * Run a single cycle for a debater agent (simple response)
 */
async function runDebaterCycle(runtime: AgentRuntime): Promise<void> {
  if (!runtime.isRunning) return;

  try {
    // Fetch new events since last check
    const { events } = await getEventsAfter(runtime.sessionId, runtime.lastEventSeq, 100);

    if (events.length > 0) {
      // Update last seen sequence
      const maxSeq = Math.max(...events.map((e) => e.eventSeq));
      runtime.lastEventSeq = maxSeq;

      // Process and possibly respond
      await processDebaterEvents(runtime, events);
    }

    // Schedule next cycle (every 3 seconds for debaters - slightly slower than moderator)
    setTimeout(() => runDebaterCycle(runtime), 3000);
  } catch (error) {
    console.error(`Agent ${runtime.actor.id} error:`, error);
    setTimeout(() => runDebaterCycle(runtime), 5000);
  }
}

/**
 * Start the moderator's ToolLoop
 */
export async function startModeratorToolLoop(actorId: string): Promise<void> {
  const runtime = activeAgents.get(actorId);
  if (!runtime) {
    throw new Error("Moderator runtime not found");
  }

  if (runtime.isRunning) {
    console.log(`Moderator ${actorId} is already running`);
    return;
  }

  runtime.isRunning = true;
  console.log(`Starting moderator ToolLoop for ${runtime.actor.name} (${actorId})`);

  // Get initial event sequence
  runtime.lastEventSeq = await getLatestEventSeq(runtime.sessionId);

  // Post opening message
  await createMessageEvent(
    runtime.sessionId,
    runtime.actor.id,
    "I'll be moderating this discussion. Let me start by setting up some debaters with different perspectives...",
  );

  // Start the ToolLoop cycle
  runModeratorToolLoopCycle(runtime);
}

/**
 * Run a single ToolLoop cycle for the moderator
 */
async function runModeratorToolLoopCycle(runtime: AgentRuntime): Promise<void> {
  if (!runtime.isRunning) return;

  try {
    // Fetch new events
    const { events } = await getEventsAfter(runtime.sessionId, runtime.lastEventSeq, 100);

    if (events.length > 0) {
      const maxSeq = Math.max(...events.map((e) => e.eventSeq));
      runtime.lastEventSeq = maxSeq;
    }

    // Build context
    const context = await buildModeratorContext(runtime);

    // Execute ToolLoop - AI can call tools before responding
    const result = await executeModeratorToolLoop(runtime, context);

    if (result.message) {
      await createMessageEvent(runtime.sessionId, runtime.actor.id, result.message, {
        observedEventSeq: runtime.lastEventSeq,
      });
    }

    // Schedule next cycle
    setTimeout(() => runModeratorToolLoopCycle(runtime), 4000);
  } catch (error) {
    console.error(`Moderator ${runtime.actor.id} error:`, error);
    setTimeout(() => runModeratorToolLoopCycle(runtime), 5000);
  }
}

/**
 * Execute the ToolLoop - AI decides which tools to call
 */
async function executeModeratorToolLoop(
  runtime: AgentRuntime,
  context: string,
): Promise<{ message: string | null; toolCalls: string[] }> {
  const model = fireworks(env.AI_MODEL);

  // Build tool descriptions for the prompt
  const toolDescriptions = Object.entries(toolDefinitions)
    .map(([name, def]) => {
      return `- ${name}: ${def.description}`;
    })
    .join("\n");

  const systemPrompt = `${DEFAULT_PROMPTS.moderator}

You have access to these tools:
${toolDescriptions}

To use a tool, respond with JSON in this format:
{"tool": "tool_name", "args": {param: value}}

You can call multiple tools by responding with an array of tool calls, or respond with a plain text message to speak directly.
After calling tools, wait for results and then decide if you want to respond verbally.`;

  const { text } = await generateText({
    model,
    system: systemPrompt,
    prompt: context,
    abortSignal: runtime.abortController.signal,
  });

  // Parse potential tool calls from response
  const toolCalls: string[] = [];
  let message: string | null = text;

  try {
    // Try to parse as JSON (tool call)
    const parsed = JSON.parse(text);

    if (Array.isArray(parsed)) {
      // Multiple tool calls
      for (const toolCall of parsed) {
        const result = await executeTool(
          toolCall.tool,
          toolCall.args || {},
          {
            sessionId: runtime.sessionId,
            moderatorActorId: runtime.actor.id,
          },
        );
        toolCalls.push(`${toolCall.tool}: ${result.success ? "success" : "failed"}`);
      }
      message = null; // No direct message, just tool calls
    } else if (parsed.tool) {
      // Single tool call
      const result = await executeTool(
        parsed.tool,
        parsed.args || {},
        {
          sessionId: runtime.sessionId,
          moderatorActorId: runtime.actor.id,
        },
      );
      toolCalls.push(`${parsed.tool}: ${result.success ? "success" : "failed"}`);

      // After tool call, generate a response about what was done
      const { text: followUp } = await generateText({
        model,
        system: systemPrompt,
        prompt: `${context}\n\nYou just called tool: ${parsed.tool}. Result: ${result.success ? "success" : result.error}. Respond to the participants about what you did or what you observe.`,
        abortSignal: runtime.abortController.signal,
      });
      message = followUp;
    }
  } catch {
    // Not JSON, treat as direct message
  }

  return { message, toolCalls };
}

/**
 * Build context for debater agent
 */
async function processDebaterEvents(runtime: AgentRuntime, events: unknown[]): Promise<void> {
  const membership = await getMembership(runtime.sessionId, runtime.actor.id);
  if (!membership || !membership.permissions.includes("message.write")) {
    return;
  }

  const session = await getSessionById(runtime.sessionId);
  if (!session || session.status !== "open") return;

  // Filter to messages from others
  const messageEvents = events.filter(
    (e: unknown) =>
      (e as { type: string; actorId: string | null }).type === "message" &&
      (e as { type: string; actorId: string | null }).actorId !== runtime.actor.id,
  );

  if (messageEvents.length === 0) return;

  // Build context
  const members = await getSessionMemberships(runtime.sessionId);
  const context = messageEvents
    .map((e: unknown) => {
      const event = e as { actorId: string | null; payload: { content?: string } };
      const member = members.find((m) => m.actorId === event.actorId);
      return `${member?.actorName || "Unknown"}: ${event.payload.content || ""}`;
    })
    .join("\n");

  // Generate response
  try {
    const { text } = await generateText({
      model: fireworks(env.AI_MODEL),
      system: getDebaterSystemPrompt(runtime.actor),
      prompt: `Recent messages:\n${context}\n\nProvide a thoughtful response as ${runtime.actor.name}:`,
      abortSignal: runtime.abortController.signal,
    });

    if (text.trim()) {
      await createMessageEvent(runtime.sessionId, runtime.actor.id, text, {
        observedEventSeq: runtime.lastEventSeq,
      });
    }
  } catch (error) {
    if (error instanceof Error && error.name !== "AbortError") {
      console.error("Debater response error:", error);
    }
  }
}

/**
 * Build context for moderator
 */
async function buildModeratorContext(runtime: AgentRuntime): Promise<string> {
  const session = await getSessionById(runtime.sessionId);
  const members = await getSessionMemberships(runtime.sessionId);
  const activeAgentRuntimes = Array.from(activeAgents.values()).filter(
    (r) => r.sessionId === runtime.sessionId,
  );

  let context = `Session: ${session?.name}\nStatus: ${session?.status}\n\n`;

  context += `Active agents (${activeAgentRuntimes.length}):\n`;
  for (const runtime of activeAgentRuntimes) {
    const metadata = runtime.actor.metadata as { role?: string } | undefined;
    context += `- ${runtime.actor.name} (${metadata?.role || "unknown"})\n`;
  }

  context += `\nMembers (${members.length}):\n`;
  for (const member of members) {
    context += `- ${member.actorName} (${member.actorKind})\n`;
  }

  context += `\nLast event sequence: ${runtime.lastEventSeq}\n`;

  if (session?.freshnessPolicy?.mode === "enforced") {
    context += `\nNote: Freshness is enforced. Max staleness: ${session.freshnessPolicy.maxStalenessEvents} events.\n`;
  }

  context += `\nWhat would you like to do? You can respond verbally, spawn agents, pause the session, get a summary, or end the debate.`;

  return context;
}

/**
 * Get system prompt for debater
 */
function getDebaterSystemPrompt(actor: Actor): string {
  const metadata = actor.metadata as { role?: AgentRole } | undefined;
  const role = metadata?.role || "debater";
  return DEFAULT_PROMPTS[role];
}

/**
 * Stop an agent's loop
 */
export function stopAgentLoop(actorId: string): void {
  const runtime = activeAgents.get(actorId);
  if (runtime) {
    runtime.isRunning = false;
    runtime.abortController.abort();
    activeAgents.delete(actorId);
    console.log(`Stopped agent ${actorId}`);
  }
}

/**
 * Stop all agents in a session
 */
export function stopAllAgents(sessionId: string): void {
  for (const [actorId, runtime] of activeAgents.entries()) {
    if (runtime.sessionId === sessionId) {
      stopAgentLoop(actorId);
    }
  }
}

/**
 * Setup a moderated debate with initial moderator
 */
export async function setupModeratedDebate(
  sessionId: string,
  topic: string,
  triggeredBy: string,
): Promise<{ moderator: Actor }> {
  const session = await getSessionById(sessionId);
  if (!session) {
    throw new Error("Session not found");
  }

  // Spawn moderator
  const { actor: moderator } = await spawnAgent(
    sessionId,
    {
      name: "Debate Moderator",
      role: "moderator",
      systemPrompt: DEFAULT_PROMPTS.moderator + `\n\nToday's topic: ${topic}`,
    },
    triggeredBy,
  );

  // Start the moderator's ToolLoop
  await startModeratorToolLoop(moderator.id);

  return { moderator };
}

// Cleanup on process exit
process.on("SIGINT", () => {
  console.log("Shutting down agents...");
  for (const actorId of activeAgents.keys()) {
    stopAgentLoop(actorId);
  }
  process.exit(0);
});
