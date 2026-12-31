import "server-only";
import { clientDb } from "../db";
import { deriveKey } from "@rescript/ai";
import { platformDb } from "../db";
import { databaseLessonStore, memoryLessonStore, type LessonStore } from "./lessons";
import { contribute, databasePatternStore, memoryPatternStore, type PatternStore } from "./platformPatterns";

/**
 * THE LESSON STORE BOUND TO THE STUDIO (I11): `import_lessons` in the workspace's own client database, through the
 * service role. Without a database (the sandbox, a local Studio) a process-wide memory store answers instead.
 */
const hasDatabase = () => !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
const g = globalThis as unknown as { __rescriptLessonMemory?: LessonStore; __rescriptPatternMemory?: PatternStore };

/** the shared patterns (migration 0135): in the platform's database, or in memory where there is none */
export function platformPatternStore(): PatternStore {
  return hasDatabase() ? databasePatternStore(platformDb()) : (g.__rescriptPatternMemory ??= memoryPatternStore());
}
/** the key a workspace's votes are hashed with; null when this server has no key, and then nothing is cast */
export const patternVoterKey = (): Buffer | null => deriveKey("platform-pattern-voter");

/**
 * The workspace's lesson store. Adding to it also casts the workspace's settled choices as votes toward shared
 * patterns — only when the workspace has switched sharing on (`contribute` checks), and never at the cost of the
 * import: a vote that cannot be cast is logged and forgotten.
 */
export function importLessonStore(customerId: string | null = null): LessonStore {
  const base = hasDatabase() ? databaseLessonStore(clientDb(customerId)) : (g.__rescriptLessonMemory ??= memoryLessonStore());
  return {
    list: (c) => base.list(c),
    async add(c, lessons, userId) {
      const r = await base.add(c, lessons, userId);
      if (r.stored && c) {
        try { const all = await base.list(c); await contribute(platformPatternStore(), c, all.lessons, patternVoterKey()); }
        catch (e) { console.warn("[rescript:patterns] the workspace's settled choices were not counted", { error: (e as Error).message }); }
      }
      return r;
    },
  };
}
