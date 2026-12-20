import { Pool, type PoolClient } from "pg";
import { BROWSER_DATA_MODE } from "./data-mode";

const globalDatabase = globalThis as typeof globalThis & {
  giftExchangePool?: Pool;
};

export const db =
  globalDatabase.giftExchangePool ??
  new Pool({
    connectionString: BROWSER_DATA_MODE
      ? "postgresql://127.0.0.1:1/disabled"
      : process.env.DATABASE_URL,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
    allowExitOnIdle: process.env.NODE_ENV !== "production",
  });

if (process.env.NODE_ENV !== "production") {
  globalDatabase.giftExchangePool = db;
}

export function hasDatabaseConfiguration() {
  return Boolean(process.env.DATABASE_URL);
}

export async function withTransaction<T>(
  operation: (client: PoolClient) => Promise<T>,
) {
  if (BROWSER_DATA_MODE)
    throw new Error("Server database is disabled in browser mode");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
