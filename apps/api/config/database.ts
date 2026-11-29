import env from "#start/env";
import app from "@adonisjs/core/services/app";
import { defineConfig } from "@adonisjs/lucid";

const dbConfig = defineConfig({
  /**
   * Default connection used for all queries.
   */
  connection: "pg",

  connections: {
    /**
     * The self-hosted Supabase Postgres. Tables are created by the SQL
     * migrations in /supabase/migrations, not by Lucid, so Lucid migrations
     * and schema generation are off.
     */
    pg: {
      client: "pg",
      connection: {
        host: env.get("DB_HOST"),
        port: env.get("DB_PORT"),
        user: env.get("DB_USER"),
        password: env.get("DB_PASSWORD").release(),
        database: env.get("DB_DATABASE"),
      },
      pool: { min: 0, max: 4 },
      migrations: {
        naturalSort: true,
        paths: [],
      },
      schemaGeneration: {
        enabled: false,
      },
      debug: app.inDev,
    },
  },
});

export default dbConfig;
