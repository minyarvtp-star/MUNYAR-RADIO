import pg from "pg";
import { config } from "./config.js";
const { Pool } = pg;
export const pool = config.DATABASE_URL ? new Pool({ connectionString: config.DATABASE_URL, ssl: config.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined, max: 8, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 }) : null;
export async function dbReady() {
  if (!pool) return false;
  await pool.query("SELECT 1");
  return true;
}
