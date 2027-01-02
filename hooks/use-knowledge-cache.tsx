"use client";

import { useAuth } from "@clerk/nextjs";
import { createContext, useContext, useEffect, useReducer, type ReactNode } from "react";

import { subscribeMemoryChange } from "@/components/memory/memory-change";

const KnowledgeCacheContext = createContext<string | null>(null);

/** Keep an invalidation key, never a portrait. Older builds stored text in the tab.
 * Discard it on mount, including when a signed-out tab changes accounts. */
export function KnowledgeCacheProvider({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  const [revision, invalidate] = useReducer((value: number) => value + 1, 0);

  useEffect(() => {
    try {
      sessionStorage.removeItem("organic-llm:knowledge-cache");
    } catch {
      // Storage may be disabled.
    }

    return subscribeMemoryChange(invalidate);
  }, []);

  return (
    <KnowledgeCacheContext.Provider value={`${userId ?? ""}:${revision}`}>
      {children}
    </KnowledgeCacheContext.Provider>
  );
}

export function useKnowledgeCache() {
  const key = useContext(KnowledgeCacheContext);

  if (key === null) throw new Error("useKnowledgeCache must be used within KnowledgeCacheProvider");

  return key;
}
