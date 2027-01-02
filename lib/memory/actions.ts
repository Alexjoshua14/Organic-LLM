"use server";

// The only client-callable wrappers. No owner, arbitrary filters or write metadata cross this boundary.
import * as memory from "./operations";

export async function getCurrentUserMemories() {
  return memory.getCurrentUserMemories();
}

export async function getCurrentUserMemoriesBySearch(query: string, limit?: number) {
  return memory.getCurrentUserMemoriesBySearch(query, limit);
}
