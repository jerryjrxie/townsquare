import "dotenv/config";
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    CORS_ORIGIN: z.url(),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    // AI Provider Configuration (Fireworks AI)
    AI_PROVIDER: z.enum(["fireworks", "openai"]).default("fireworks"),
    AI_BASE_URL: z.string().url().default("https://api.fireworks.ai/inference/v1"),
    AI_API_KEY: z.string().min(1),
    AI_MODEL: z.string().default("accounts/fireworks/routers/kimi-k2p5-turbo"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
