import type { InferSelectModel } from "drizzle-orm";
import type { users } from "./db/schema.js";

export type UserRow = InferSelectModel<typeof users>;

export type HonoVariables = {
  user: UserRow;
  userId: string;
  sessionId: string;
};
