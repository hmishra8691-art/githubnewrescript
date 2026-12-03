import "server-only";
import { clientDb } from "../db";
import { databaseLessonStore, memoryLessonStore, type LessonStore } from "./lessons";

/**
 * THE LESSON STORE BOUND TO THE STUDIO (I11): `import_lessons` in the workspace's own client database, through the
 * service role. Without a database (the sandbox, a local Studio) a process-wide memory store answers instead.
 */
const hasDatabase = () => !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
const g = globalThis as unknown as { __rescriptLessonMemory?: LessonStore };
export function importLessonStore(customerId: string | null = null): LessonStore {
  return hasDatabase() ? databaseLessonStore(clientDb(customerId)) : (g.__rescriptLessonMemory ??= memoryLessonStore());
}
