import { createContext, useCallback, useContext, useEffect, useState } from "react";

interface Actor {
  id: string;
  kind: "human" | "agent";
  lifecycle: "persistent" | "ephemeral";
  name: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

interface ActorContextValue {
  currentActor: Actor | null;
  setCurrentActor: (actor: Actor) => void;
  isLoading: boolean;
}

const ActorContext = createContext<ActorContextValue | null>(null);

const STORAGE_KEY = "townsquare-current-actor";

export function ActorProvider({ children }: { children: React.ReactNode }) {
  const [currentActor, setCurrentActorState] = useState<Actor | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Actor;
        setCurrentActorState(parsed);
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
    setIsLoading(false);
  }, []);

  const setCurrentActor = useCallback((actor: Actor) => {
    setCurrentActorState(actor);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(actor));
  }, []);

  return (
    <ActorContext.Provider value={{ currentActor, setCurrentActor, isLoading }}>
      {children}
    </ActorContext.Provider>
  );
}

export function useActor() {
  const context = useContext(ActorContext);
  if (!context) {
    throw new Error("useActor must be used within an ActorProvider");
  }
  return context;
}

export function useCurrentActor() {
  const { currentActor, isLoading } = useActor();
  return { actor: currentActor, isLoading };
}
