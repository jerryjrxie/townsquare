import { Button } from "@my-better-t-app/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@my-better-t-app/ui/components/card";
import { Input } from "@my-better-t-app/ui/components/input";
import { Label } from "@my-better-t-app/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@my-better-t-app/ui/components/select";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { useActor, useCurrentActor } from "@/hooks/use-actor";
import { client } from "@/utils/orpc";

export const Route = createFileRoute("/")({
  component: HomeComponent,
});

function HomeComponent() {
  const { actor, isLoading } = useCurrentActor();
  const { setCurrentActor } = useActor();

  const [name, setName] = useState("");
  const [kind, setKind] = useState<"human" | "agent">("human");

  const createActor = useMutation({
    mutationFn: async (input: { kind: "human" | "agent"; lifecycle: "persistent" | "ephemeral"; name: string }) => {
      return client.townsquare.createActor(input);
    },
    onSuccess: (data) => {
      const actor = {
        ...data,
        metadata: data.metadata as Record<string, unknown> | undefined,
        createdAt: data.createdAt.toISOString(),
      };
      setCurrentActor(actor);
      toast.success(`Actor "${data.name}" created successfully!`);
    },
    onError: (error: Error) => {
      toast.error(`Failed to create actor: ${error.message}`);
    },
  });

  const handleCreateActor = (e: React.FormEvent) => {
    e.preventDefault();
    createActor.mutate({
      kind,
      lifecycle: "persistent",
      name,
    });
  };

  if (isLoading) {
    return (
      <div className="container mx-auto max-w-2xl px-4 py-8">
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-48 rounded bg-muted" />
          <div className="h-32 rounded bg-muted" />
        </div>
      </div>
    );
  }

  if (actor) {
    return (
      <div className="container mx-auto max-w-2xl px-4 py-8">
        <Card>
          <CardHeader>
            <CardTitle>Welcome, {actor.name}!</CardTitle>
            <CardDescription>
              You are logged in as a {actor.kind} actor.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Actor ID: <code className="rounded bg-muted px-1">{actor.id}</code>
            </p>
            <Link to="/sessions">
              <Button className="w-full">View Your Sessions</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-2xl px-4 py-8">
      <div className="mb-8 text-center">
        <h1 className="mb-2 text-3xl font-bold">TownSquare</h1>
        <p className="text-muted-foreground">
          A shared session platform for human and agent collaboration
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create Your Actor</CardTitle>
          <CardDescription>
            Set up your identity to start participating in sessions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateActor} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Your Name</Label>
              <Input
                id="name"
                placeholder="e.g., Alice or DebateBot"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="kind">Actor Type</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as "human" | "agent")}>
                <SelectTrigger id="kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="human">Human</SelectItem>
                  <SelectItem value="agent">Agent</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button 
              type="submit" 
              className="w-full"
              disabled={createActor.isPending || !name}
            >
              {createActor.isPending ? "Creating..." : "Create Actor & Get Started"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
