import { defineConfig } from "drizzle-kit";

// Generates SQL migrations into ./drizzle; wrangler applies them to D1 (see wrangler.jsonc migrations_dir).
export default defineConfig({
  out: "./drizzle",
  schema: "./worker/db/schema.ts",
  dialect: "sqlite",
});
