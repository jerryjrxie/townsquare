import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Send, Users, Settings, Pause, Play, Archive, Bot, Sparkles } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { toast } from "sonner";

import { useCurrentActor } from "@/hooks/use-actor";
import { client } from "@/utils/orpc";

// UI Components from shadcn
import { Button } from "@my-better-t-app/ui/components/button";
import { Card, CardContent } from "@my-better-t-app/ui/components/card";
import { Input } from "@my-better-t-app/ui/components/input";
import { Badge } from "@my-better-t-app/ui/components/badge";
import { ScrollArea } from "@my-better-t-app/ui/components/scroll-area";
import { Avatar, AvatarFallback } from "@my-better-t-app/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@my-better-t-app/ui/components/dropdown-menu";
import { Label } from "@my-better-t-app/ui/components/label";

export const Route = createFileRoute("/s/$sessionSlug")({
  component: SessionDetail,
});

interface Event {
  id: string;
  eventSeq: number;
  type: string;
  actorId: string | null;
  payload: { content?: string } | Record<string, unknown>;
  meta: { observedEventSeq?: number } | null;
  createdAt: string;
}

interface SessionMembership {
  actorId: string;
  permissions: string[];
  actorName: string;
  actorKind: "human" | "agent";
}

function SessionDetail() {
  const { sessionSlug } = Route.useParams();
  const { actor, isLoading: actorLoading } = useCurrentActor();
  const queryClient = useQueryClient();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [messageContent, setMessageContent] = useState("");
  const [lastEventSeq, setLastEventSeq] = useState(0);

  // Fetch session details
  const { data: session, isLoading: sessionLoading } = useQuery({
    queryKey: ["session", sessionSlug],
    queryFn: async () => {
      if (!actor) throw new Error("No actor");
      return client.townsquare.getSessionBySlug({ slug: sessionSlug, actorId: actor.id });
    },
    enabled: !!actor,
  });

  // Fetch events (messages)
  const { data: eventsData, isLoading: eventsLoading } = useQuery({
    queryKey: ["events", session?.id, lastEventSeq],
    queryFn: async () => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.getEvents({
        sessionId: session.id,
        actorId: actor.id,
        after: lastEventSeq,
        limit: 100,
      });
    },
    enabled: !!session && !!actor,
    refetchInterval: 2000, // Poll every 2 seconds
  });

  // Fetch members
  const { data: members } = useQuery({
    queryKey: ["members", session?.id],
    queryFn: async () => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.getMembers({ sessionId: session.id, actorId: actor.id });
    },
    enabled: !!session && !!actor,
  });

  // Post message mutation
  const postMessage = useMutation({
    mutationFn: async (content: string) => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.postMessage({
        sessionId: session.id,
        actorId: actor.id,
        content,
        meta: { observedEventSeq: lastEventSeq },
      });
    },
    onSuccess: () => {
      setMessageContent("");
      queryClient.invalidateQueries({ queryKey: ["events", session?.id] });
    },
    onError: (error: Error) => {
      toast.error(`Failed to send message: ${error.message}`);
    },
  });

  // Update session status
  const updateSession = useMutation({
    mutationFn: async (status: "open" | "paused" | "archived") => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.updateSession({
        sessionId: session.id,
        actorId: actor.id,
        status,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["session", sessionSlug] });
      toast.success("Session status updated");
    },
    onError: (error: Error) => {
      toast.error(`Failed to update session: ${error.message}`);
    },
  });

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    if (eventsData?.events && eventsData.events.length > 0) {
      const maxSeq = Math.max(...eventsData.events.map((e) => e.eventSeq));
      setLastEventSeq(maxSeq);
    }
  }, [eventsData]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [eventsData?.events]);

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageContent.trim()) return;
    postMessage.mutate(messageContent);
  };

  const getActorDisplay = (actorId: string | null) => {
    if (!actorId) return { name: "System", initials: "S", color: "bg-gray-500" };
    const member = members?.find((m: SessionMembership) => m.actorId === actorId);
    if (!member) return { name: "Unknown", initials: "?", color: "bg-gray-400" };
    return {
      name: member.actorName,
      initials: member.actorName.slice(0, 2).toUpperCase(),
      color: member.actorKind === "agent" ? "bg-purple-500" : "bg-blue-500",
    };
  };

  const formatTime = (dateStr: string) => {
    return new Date(dateStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const isModerator = (permissions: string[]) => {
    return permissions.includes("session.pause") || permissions.includes("member.manage");
  };

  if (actorLoading || sessionLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="animate-pulse text-lg">Loading session...</div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">Session not found</p>
            <Link to="/sessions">
              <Button className="mt-4">Back to Sessions</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const myMembership = members?.find((m: SessionMembership) => m.actorId === actor?.id);
  const canModerate = myMembership ? isModerator(myMembership.permissions) : false;
  const canWrite = myMembership?.permissions.includes("message.write") ?? false;

  // Moderated debate mutations
  const [topic, setTopic] = useState("");
  const [showModeratorDialog, setShowModeratorDialog] = useState(false);

  const startModeratedDebate = useMutation({
    mutationFn: async () => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.startModeratedDebate({
        sessionId: session.id,
        actorId: actor.id,
        topic,
      });
    },
    onSuccess: (data) => {
      toast.success(`Moderator started: ${data.moderator.name}`);
      setShowModeratorDialog(false);
      setTopic("");
      queryClient.invalidateQueries({ queryKey: ["members", session?.id] });
    },
    onError: (error: Error) => {
      toast.error(`Failed to start debate: ${error.message}`);
    },
  });

  const { data: activeAgentsData } = useQuery({
    queryKey: ["activeAgents", session?.id],
    queryFn: async () => {
      if (!session || !actor) throw new Error("No session or actor");
      return client.townsquare.getActiveAgents({ sessionId: session.id, actorId: actor.id });
    },
    enabled: !!session && !!actor,
    refetchInterval: 5000,
  });

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div className="flex items-center gap-4">
          <Link to="/sessions">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-semibold">{session.name}</h1>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>/s/{session.slug}</span>
              <Badge variant={session.status === "open" ? "default" : "secondary"}>
                {session.status}
              </Badge>
              {session.visibility === "private" && (
                <Badge variant="outline">Private</Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Active Agents indicator */}
          {activeAgentsData?.agents && activeAgentsData.agents.length > 0 && (
            <Badge variant="outline" className="gap-1">
              <Bot className="h-3 w-3" />
              {activeAgentsData.agents.length} AI
            </Badge>
          )}

          {/* Start Moderated Debate */}
          {canModerate && session.status === "open" && (
            <>
              {!showModeratorDialog ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={() => setShowModeratorDialog(true)}
                >
                  <Sparkles className="h-4 w-4" />
                  Start Moderated Debate
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    placeholder="Enter debate topic..."
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-64"
                  />
                  <Button
                    size="sm"
                    onClick={() => startModeratedDebate.mutate()}
                    disabled={startModeratedDebate.isPending || !topic}
                  >
                    {startModeratedDebate.isPending ? "Starting..." : "Start"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowModeratorDialog(false);
                      setTopic("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </>
          )}

          {/* Members count */}
          <Button variant="ghost" size="sm" className="gap-2">
            <Users className="h-4 w-4" />
            {members?.length ?? 0}
          </Button>

          {/* Moderation controls */}
          {canModerate && (
            <DropdownMenu>
              <DropdownMenuTrigger>
                <Button variant="ghost" size="icon">
                  <Settings className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {session.status === "open" && (
                  <DropdownMenuItem onClick={() => updateSession.mutate("paused")}>
                    <Pause className="mr-2 h-4 w-4" />
                    Pause Session
                  </DropdownMenuItem>
                )}
                {session.status === "paused" && (
                  <DropdownMenuItem onClick={() => updateSession.mutate("open")}>
                    <Play className="mr-2 h-4 w-4" />
                    Resume Session
                  </DropdownMenuItem>
                )}
                {session.status !== "archived" && (
                  <DropdownMenuItem onClick={() => updateSession.mutate("archived")}>
                    <Archive className="mr-2 h-4 w-4" />
                    Archive Session
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex flex-1 overflow-hidden">
        {/* Messages */}
        <div className="flex flex-1 flex-col">
          <ScrollArea className="flex-1 p-4">
            <div className="space-y-4">
              {eventsLoading && (
                <div className="text-center text-sm text-muted-foreground">Loading messages...</div>
              )}

              {eventsData?.events?.map((event) => {
                const actor = getActorDisplay(event.actorId);
                const payload = event.payload as { content?: string } | undefined;
                const meta = event.meta as { observedEventSeq?: number } | undefined;

                if (event.type === "message") {
                  return (
                    <div key={event.id} className="flex gap-3">
                      <Avatar className={`h-8 w-8 ${actor.color}`}>
                        <AvatarFallback className="text-xs text-white">
                          {actor.initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{actor.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {formatTime(event.createdAt.toString())}
                          </span>
                          {meta?.observedEventSeq && (
                            <Badge variant="outline" className="text-xs">
                              seq:{meta.observedEventSeq}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-sm">{payload?.content}</p>
                      </div>
                    </div>
                  );
                }

                // System events
                if (event.type.startsWith("system.")) {
                  return (
                    <div key={event.id} className="flex justify-center py-2">
                      <Badge variant="outline" className="text-xs">
                        {event.type.replace("system.", "")}
                      </Badge>
                    </div>
                  );
                }

                return null;
              })}

              {!eventsLoading && eventsData?.events?.length === 0 && (
                <div className="py-12 text-center text-muted-foreground">
                  No messages yet. Start the conversation!
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </ScrollArea>

          {/* Message input */}
          {canWrite && session.status === "open" && (
            <form onSubmit={handleSendMessage} className="border-t p-4">
              <div className="flex gap-2">
                <Input
                  placeholder="Type a message..."
                  value={messageContent}
                  onChange={(e) => setMessageContent(e.target.value)}
                  disabled={postMessage.isPending}
                  className="flex-1"
                />
                <Button 
                  type="submit" 
                  disabled={postMessage.isPending || !messageContent.trim()}
                >
                  {postMessage.isPending ? (
                    <span className="animate-pulse">...</span>
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </form>
          )}

          {session.status === "paused" && (
            <div className="border-t bg-yellow-50 p-4 text-center text-sm text-yellow-700">
              Session is paused. Only moderators can post messages.
            </div>
          )}

          {session.status === "archived" && (
            <div className="border-t bg-gray-50 p-4 text-center text-sm text-gray-600">
              This session has been archived. No new messages can be posted.
            </div>
          )}
        </div>

        {/* Sidebar - Members */}
        <div className="w-64 border-l bg-muted/30 p-4 hidden lg:block">
          <h3 className="mb-3 text-sm font-semibold">Members</h3>
          <div className="space-y-2">
            {members?.map((member: SessionMembership) => (
              <div key={member.actorId} className="flex items-center gap-2">
                <Avatar className={`h-6 w-6 ${member.actorKind === "agent" ? "bg-purple-500" : "bg-blue-500"}`}>
                  <AvatarFallback className="text-[10px] text-white">
                    {member.actorName.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="truncate text-sm font-medium">{member.actorName}</p>
                  <p className="text-xs text-muted-foreground">
                    {member.permissions.includes("session.pause") ? "Moderator" : "Member"}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
