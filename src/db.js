import dotenv from "dotenv";
import { Pool } from "pg";

dotenv.config();

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS persons (
      id SERIAL PRIMARY KEY,
      first_name TEXT NOT NULL,
      last_name  TEXT NOT NULL,
      age        INTEGER NOT NULL CHECK (age >= 0),
      additional_info JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

/**
 * Insert a batch of rows (first_name, last_name, age, additional_info)
 * rows: Array<{ first_name, last_name, age, additional_info (object) }>
 */
export async function insertBatch(rows) {
  if (!rows.length) return 0;

  const placeholders = [];
  const values = [];
  let p = 1;

  for (const r of rows) {
    placeholders.push(`($${p++}, $${p++}, $${p++}, $${p++}::jsonb)`);
    values.push(
      r.first_name,
      r.last_name,
      r.age,
      JSON.stringify(r.additional_info)
    );
  }

  const sql = `
    INSERT INTO persons (first_name, last_name, age, additional_info)
    VALUES ${placeholders.join(",")}
    RETURNING id
  `;
  const res = await pool.query(sql, values);
  return res.rowCount;
}

export async function computeAgeDistributionAndLog() {
  const q = `
    SELECT
      COUNT(*)::int AS total,
      SUM(CASE WHEN age < 20 THEN 1 ELSE 0 END)::int AS lt20,
      SUM(CASE WHEN age BETWEEN 20 AND 40 THEN 1 ELSE 0 END)::int AS btw20_40,
      SUM(CASE WHEN age > 40 AND age <= 60 THEN 1 ELSE 0 END)::int AS btw40_60,
      SUM(CASE WHEN age > 60 THEN 1 ELSE 0 END)::int AS gt60
    FROM persons
  `;
  const {
    rows: [r],
  } = await pool.query(q);

  const pct = (n) => (r.total ? Math.round((100 * n) / r.total) : 0);

  console.log("Age-Group % Distribution");
  console.log(`< 20     ${pct(r.lt20)}`);
  console.log(`20 to 40 ${pct(r.btw20_40)}`);
  console.log(`40 to 60 ${pct(r.btw40_60)}`);
  console.log(`> 60     ${pct(r.gt60)}`);
}
