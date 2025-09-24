import express from "express";
import dotenv from "dotenv";
import path from "path";
import fs from "fs/promises";
import { fileURLToPath } from "url";
import { parseCsvFile } from "./csvStream.js";
import { undot } from "./undot.js";
import {
  pool,
  initDb,
  insertBatch,
  computeAgeDistributionAndLog,
} from "./db.js";

dotenv.config();

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_CSV_PATH = process.env.CSV_PATH;
const BATCH_SIZE = Math.max(1, Number(process.env.BATCH_SIZE) || 1000);

app.get("/health", (_req, res) => res.json({ ok: true }));

/**
 * POST /import
 * Body: { path?: string }
 * - Reads CSV from body.path or env CSV_PATH
 * - Mandatory headers: name.firstName, name.lastName, age
 * - Maps mandatory fields to columns; rest to additional_info JSONB
 * - Streaming parse + batched inserts (handles 50k+ rows)
 * - After import, prints age distribution to console
 */
app.post("/import", async (req, res) => {
  const inputPath = req.body?.path || DEFAULT_CSV_PATH;
  if (!inputPath)
    return res
      .status(400)
      .json({ error: "CSV path is required (env CSV_PATH or body.path)" });

  const resolved = path.resolve(inputPath);

  try {
    await fs.access(resolved);
  } catch {
    return res.status(404).json({ error: `CSV file not found at ${resolved}` });
  }

  try {
    const result = await importCsv(resolved, { batchSize: BATCH_SIZE });
    // Print age distribution after successful import
    await computeAgeDistributionAndLog();
    res.json({ source: resolved, ...result });
  } catch (e) {
    console.error("Import failed:", e);
    res.status(500).json({ error: e.message });
  }
});

app.get("/records", async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 500); // max 500 rows
    const offset = Number(req.query.offset) || 0;

    const r = await pool.query(
      `SELECT id, first_name, last_name, age, additional_info, created_at
       FROM persons
       ORDER BY id DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json({
      total: r.rowCount,
      limit,
      offset,
      records: r.rows,
    });
  } catch (err) {
    console.error("Error in /records:", err);
    res.status(500).json({ error: err.message });
  }
});

async function importCsv(csvPath, { batchSize = 1000 } = {}) {
  let headers = null;
  const mandatory = ["name.firstName", "name.lastName", "age"];
  const errors = [];

  let total = 0;
  let inserted = 0;

  let batch = [];

  const gen = parseCsvFile(csvPath);
  let rowIndex = 0;

  for await (const row of gen) {
    rowIndex++;

    if (!headers) {
      headers = row.map((h) => stripBOM(h.trim()));
      // quick check: mandatory headers exist
      for (const m of mandatory) {
        if (!headers.includes(m)) {
          throw new Error(`Missing mandatory header: ${m}`);
        }
      }
      continue;
    }

    total++;

    const flat = rowToFlat(headers, row);

    const firstName = flat["name.firstName"]?.trim();
    const lastName = flat["name.lastName"]?.trim();
    const ageStr = flat["age"]?.trim();
    const age = Number(ageStr);

    const errs = [];
    if (!firstName) errs.push("name.firstName is required");
    if (!lastName) errs.push("name.lastName is required");
    if (ageStr === undefined || ageStr === "") errs.push("age is required");
    else if (!Number.isFinite(age)) errs.push("age must be a number");
    else if (age < 0) errs.push("age must be >= 0");

    if (errs.length) {
      errors.push({ row: rowIndex, errors: errs });
      continue;
    }

    // additional_info: everything except the mandatory fields
    const additionalFlat = {};
    for (const [k, v] of Object.entries(flat)) {
      if (!mandatory.includes(k)) additionalFlat[k] = v;
    }
    const additional_info = undot(additionalFlat);

    batch.push({
      first_name: firstName,
      last_name: lastName,
      age,
      additional_info,
    });

    if (batch.length >= batchSize) {
      inserted += await insertBatch(batch);
      batch = [];
    }
  }

  if (batch.length) {
    inserted += await insertBatch(batch);
  }

  return { total_rows: total, inserted, skipped: errors.length, errors };
}

function rowToFlat(headers, row) {
  const flat = {};
  for (let i = 0; i < headers.length; i++) {
    flat[headers[i]] = (row[i] ?? "").trim();
  }
  return flat;
}

function stripBOM(s = "") {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`CSV API listening on http://localhost:${PORT}`);
    });
  })
  .catch((e) => {
    console.error("Failed to init DB", e);
    process.exit(1);
  });
