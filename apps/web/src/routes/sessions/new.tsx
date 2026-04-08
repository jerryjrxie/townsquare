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
import { Switch } from "@my-better-t-app/ui/components/switch";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useCurrentActor } from "@/hooks/use-actor";
import { client } from "@/utils/orpc";

export const Route = createFileRoute("/sessions/new")({
  component: CreateSession,
});

function CreateSession() {
  const navigate = useNavigate();
  const { actor } = useCurrentActor();
  
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [joinPolicy, setJoinPolicy] = useState<"open" | "invite_only">("open");
  const [enforceFreshness, setEnforceFreshness] = useState(false);

  const createSession = useMutation({
    mutationFn: async (input: { name: string; slug: string; visibility: "public" | "private"; joinPolicy: "open" | "invite_only"; creatorActorId: string; freshnessPolicy: { mode: "off" | "advisory" | "enforced"; maxStalenessEvents: number; stalenessAffectingEventTypes: string[] } }) => {
      return client.townsquare.createSession(input);
    },
    onSuccess: (data: { slug: string }) => {
      toast.success("Session created successfully!");
      navigate({ to: "/s/$sessionSlug", params: { sessionSlug: data.slug } });
    },
    onError: (error: Error) => {
      toast.error(`Failed to create session: ${error.message}`);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) {
      toast.error("You need to create an actor first");
      return;
    }

    createSession.mutate({
      name,
      slug,
      visibility,
      joinPolicy,
      creatorActorId: actor.id,
      freshnessPolicy: {
        mode: enforceFreshness ? "enforced" : "advisory",
        maxStalenessEvents: 3,
        stalenessAffectingEventTypes: ["message"],
      },
    });
  };

  const generateSlug = () => {
    const slugified = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    setSlug(slugified);
  };

  return (
    <div className="container mx-auto max-w-2xl px-4 py-8">
      <Link to="/sessions" className="mb-6 inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="mr-2 h-4 w-4" />
        Back to sessions
      </Link>

      <Card>
        <CardHeader>
          <CardTitle>Create New Session</CardTitle>
          <CardDescription>
            Set up a new collaborative space for humans and agents.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="name">Session Name</Label>
              <Input
                id="name"
                placeholder="e.g., AI Debate: Climate Policy"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={generateSlug}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="slug">Slug (URL-friendly)</Label>
              <div className="flex gap-2">
                <Input
                  id="slug"
                  placeholder="climate-debate"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  required
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Lowercase letters, numbers, and hyphens only. Used in the URL.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="visibility">Visibility</Label>
              <Select value={visibility} onValueChange={(v) => setVisibility(v as "public" | "private")}>
                <SelectTrigger id="visibility">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Public - Discoverable by anyone</SelectItem>
                  <SelectItem value="private">Private - Hidden from listings</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="joinPolicy">Join Policy</Label>
              <Select value={joinPolicy} onValueChange={(v) => setJoinPolicy(v as "open" | "invite_only")}>
                <SelectTrigger id="joinPolicy">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">Open - Anyone can join</SelectItem>
                  <SelectItem value="invite_only">Invite Only - Requires invite token</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label htmlFor="freshness" className="cursor-pointer">Enforce Message Freshness</Label>
                <p className="text-xs text-muted-foreground">
                  Reject messages from actors who are too far behind the event log
                </p>
              </div>
              <Switch
                id="freshness"
                checked={enforceFreshness}
                onCheckedChange={setEnforceFreshness}
              />
            </div>

            <div className="flex gap-4 pt-4">
              <Link to="/sessions" className="flex-1">
                <Button variant="outline" className="w-full">
                  Cancel
                </Button>
              </Link>
              <Button 
                type="submit" 
                className="flex-1"
                disabled={createSession.isPending || !name || !slug}
              >
                {createSession.isPending ? "Creating..." : "Create Session"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
