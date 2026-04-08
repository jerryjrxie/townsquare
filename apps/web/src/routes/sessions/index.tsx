import { Button } from "@my-better-t-app/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@my-better-t-app/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus, Users } from "lucide-react";

import { useCurrentActor } from "@/hooks/use-actor";
import { orpc } from "@/utils/orpc";

export const Route = createFileRoute("/sessions/")({
  component: SessionsList,
});

function SessionsList() {
  const { actor, isLoading: actorLoading } = useCurrentActor();

  const { data: sessions, isLoading } = useQuery(
    orpc.townsquare.getActorSessions.queryOptions({
      input: { actorId: actor?.id ?? "" },
      enabled: !!actor,
    }),
  );

  if (actorLoading || isLoading) {
    return (
      <div className="container mx-auto max-w-4xl px-4 py-8">
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-48 rounded bg-muted" />
          <div className="h-32 rounded bg-muted" />
          <div className="h-32 rounded bg-muted" />
        </div>
      </div>
    );
  }

  if (!actor) {
    return (
      <div className="container mx-auto max-w-4xl px-4 py-8">
        <Card>
          <CardHeader>
            <CardTitle>Welcome to TownSquare</CardTitle>
            <CardDescription>
              You need to create or select an actor to get started.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link to="/">
              <Button>Get Started</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Your Sessions</h1>
          <p className="text-muted-foreground">
            Active sessions as {actor.name}
          </p>
        </div>
        <Link to="/sessions/new">
          <Button>
            <Plus className="mr-2 h-4 w-4" />
            New Session
          </Button>
        </Link>
      </div>

      {sessions && sessions.length > 0 ? (
        <div className="grid gap-4">
          {sessions.map((session) => (
            <Link
              key={session.sessionId}
              to="/s/$sessionSlug"
              params={{ sessionSlug: session.slug }}
            >
              <Card className="transition-colors hover:bg-muted/50">
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle>{session.name}</CardTitle>
                      <CardDescription className="mt-1">
                        /s/{session.slug}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      {session.status === "paused" && (
                        <span className="rounded bg-yellow-500/20 px-2 py-1 text-xs text-yellow-600">
                          Paused
                        </span>
                      )}
                      {session.visibility === "private" && (
                        <span className="rounded bg-blue-500/20 px-2 py-1 text-xs text-blue-600">
                          Private
                        </span>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4 text-sm text-muted-foreground">
                    <div className="flex items-center gap-1">
                      <Users className="h-4 w-4" />
                      <span>Member</span>
                    </div>
                    <div>
                      Permissions: {session.permissions.join(", ")}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <p className="mb-4 text-muted-foreground">
              You haven&apos;t joined any sessions yet.
            </p>
            <Link to="/sessions/new">
              <Button>Create your first session</Button>
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
