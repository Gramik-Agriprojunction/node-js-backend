/**
 * One-off import: root/postOffice.csv -> PostOffice (table `locations`).
 * Ignores CSV columns: id, state_id, district_id, created_at, updated_at.
 * Resolves state_name / district_name against DB (no duplicate states/districts per rules below).
 *
 * Run: npx ts-node src/scripts/importPostOfficeCsv.ts
 * Remove this file when done.
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { prisma } from "../prisma";

const CSV_FILENAME = "postOffice.csv";
const INSERT_CHUNK = 800;
const LOG_EVERY = 10_000;

const IGNORE_HEADERS = new Set([
  "id",
  "state_id",
  "district_id",
  "created_at",
  "updated_at",
]);

function normName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Minimal quoted CSV line parser (handles `"`, doubled quotes). Assumes one row per line. */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let i = 0;
  let inQ = false;
  while (i < line.length) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 2;
          continue;
        }
        inQ = false;
        i += 1;
        continue;
      }
      cur += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      inQ = true;
      i += 1;
      continue;
    }
    if (c === ",") {
      out.push(cur);
      cur = "";
      i += 1;
      continue;
    }
    cur += c;
    i += 1;
  }
  out.push(cur);
  return out.map((cell) => cell.trim());
}

function csvCellValue(raw: string): string | null {
  const t = raw.trim();
  if (t === "" || t.toUpperCase() === "NULL") {
    return null;
  }
  return t;
}

/** Skip rows where "name" is only digits (e.g. pincode wrongly in post_office_name). */
function isDigitsOnlyName(name: string | null): boolean {
  if (name == null) {
    return false;
  }
  return /^\d+$/.test(name.trim());
}

function parseHeader(line: string): Map<string, number> {
  const cells = parseCsvLine(line);
  const m = new Map<string, number>();
  cells.forEach((h, idx) => {
    const key = h.replace(/^\ufeff/, "").trim().toLowerCase().replace(/\s+/g, "_");
    m.set(key, idx);
  });
  return m;
}

function col(
  cols: Map<string, number>,
  aliases: string[],
  row: string[],
): string | null {
  for (const a of aliases) {
    const i = cols.get(a.toLowerCase());
    if (i !== undefined && row[i] !== undefined) {
      return csvCellValue(row[i]);
    }
  }
  return null;
}

const stateCache = new Map<string, number>();
const districtCache = new Map<string, number>();

async function findStateIdByName(displayName: string): Promise<number | null> {
  const n = normName(displayName);
  if (!n) {
    return null;
  }
  const cached = stateCache.get(n);
  if (cached !== undefined) {
    return cached;
  }

  const rows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "State"
    WHERE LOWER(TRIM(name)) = ${n}
    LIMIT 1
  `;
  if (rows.length > 0) {
    stateCache.set(n, rows[0].id);
    return rows[0].id;
  }

  const esc = n.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
  const likeRows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "State"
    WHERE name ILIKE ${"%" + esc + "%"}
    ORDER BY LENGTH(name) ASC
    LIMIT 1
  `;
  if (likeRows.length > 0) {
    stateCache.set(n, likeRows[0].id);
    return likeRows[0].id;
  }

  return null;
}

async function getOrCreateState(displayName: string): Promise<number> {
  const trimmed = displayName.trim().replace(/\s+/g, " ");
  const n = normName(trimmed);
  if (!n) {
    throw new Error("Empty state_name");
  }
  const existing = await findStateIdByName(trimmed);
  if (existing !== null) {
    return existing;
  }
  try {
    const created = await prisma.state.create({
      data: { name: trimmed },
    });
    stateCache.set(n, created.id);
    return created.id;
  } catch (e: unknown) {
    const code = (e as { code?: string })?.code;
    if (code === "P2002") {
      const again = await findStateIdByName(trimmed);
      if (again !== null) {
        return again;
      }
    }
    throw e;
  }
}

async function findDistrictId(
  stateId: number,
  displayName: string,
): Promise<number | null> {
  const n = normName(displayName);
  if (!n) {
    return null;
  }
  const key = `${stateId}::${n}`;
  const cached = districtCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const rows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "districts"
    WHERE "state_id" = ${stateId}
      AND LOWER(TRIM(name)) = ${n}
    LIMIT 1
  `;
  if (rows.length > 0) {
    districtCache.set(key, rows[0].id);
    return rows[0].id;
  }

  const esc = n.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
  const likeRows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "districts"
    WHERE "state_id" = ${stateId}
      AND name ILIKE ${"%" + esc + "%"}
    ORDER BY LENGTH(name) ASC
    LIMIT 1
  `;
  if (likeRows.length > 0) {
    districtCache.set(key, likeRows[0].id);
    return likeRows[0].id;
  }

  return null;
}

async function getOrCreateDistrict(
  stateId: number,
  displayName: string,
): Promise<number> {
  const trimmed = displayName.trim().replace(/\s+/g, " ");
  const n = normName(trimmed);
  if (!n) {
    throw new Error("Empty district_name");
  }
  const key = `${stateId}::${n}`;
  const existing = await findDistrictId(stateId, trimmed);
  if (existing !== null) {
    return existing;
  }
  try {
    const created = await prisma.district.create({
      data: { name: trimmed, stateId },
    });
    districtCache.set(key, created.id);
    return created.id;
  } catch (e: unknown) {
    const code = (e as { code?: string })?.code;
    if (code === "P2002") {
      const again = await findDistrictId(stateId, trimmed);
      if (again !== null) {
        return again;
      }
    }
    throw e;
  }
}

type RowInsert = {
  postOfficeName: string | null;
  pincode: number;
  districtId: number;
  stateId: number;
  block: string | null;
  taluka: string | null;
};

async function flushBuffer(buf: RowInsert[]): Promise<void> {
  if (buf.length === 0) {
    return;
  }
  await prisma.postOffice.createMany({ data: buf });
}

async function main(): Promise<void> {
  const csvPath = path.join(process.cwd(), CSV_FILENAME);
  if (!fs.existsSync(csvPath)) {
    console.error(`Missing ${CSV_FILENAME} at project root: ${csvPath}`);
    process.exit(1);
  }

  const stream = fs.createReadStream(csvPath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let lineNo = 0;
  let headerMap: Map<string, number> | null = null;
  let maxColIdx = 0;
  let buffer: RowInsert[] = [];
  let inserted = 0;
  let skipped = 0;
  let lastLogAt = 0;

  for await (const line of rl) {
    lineNo += 1;
    if (!line.trim()) {
      continue;
    }
    if (!headerMap) {
      headerMap = parseHeader(line);
      maxColIdx = Math.max(0, ...headerMap.values());
      continue;
    }

    const cols = headerMap;
    const row = parseCsvLine(line);
    if (row.length <= maxColIdx) {
      skipped += 1;
      continue;
    }

    const stateName = col(cols, ["state_name", "statename"], row);
    const districtName = col(cols, ["district_name", "districtname"], row);
    const poName = col(cols, ["post_office_name", "postofficename"], row);
    const pinRaw = col(cols, ["pincode", "pin"], row);
    const block = col(cols, ["block"], row);
    const taluka = col(cols, ["taluka"], row);

    if (!stateName || !districtName || !pinRaw) {
      skipped += 1;
      continue;
    }
    const pincode = Number(String(pinRaw).replace(/\D/g, ""));
    if (!Number.isFinite(pincode) || pincode <= 0) {
      skipped += 1;
      continue;
    }

    if (isDigitsOnlyName(poName)) {
      skipped += 1;
      continue;
    }

    try {
      const stateId = await getOrCreateState(stateName);
      const districtId = await getOrCreateDistrict(stateId, districtName);
      buffer.push({
        postOfficeName: poName,
        pincode,
        districtId,
        stateId,
        block,
        taluka,
      });
    } catch (e) {
      console.warn(`Line ${lineNo} skip:`, e);
      skipped += 1;
      continue;
    }

    if (buffer.length >= INSERT_CHUNK) {
      await flushBuffer(buffer);
      inserted += buffer.length;
      buffer = [];
      if (inserted - lastLogAt >= LOG_EVERY) {
        console.log(`Inserted ${inserted} post offices…`);
        lastLogAt = inserted;
      }
    }
  }

  await flushBuffer(buffer);
  inserted += buffer.length;

  console.log("Done.", { inserted, skipped, dataLines: lineNo - 1 });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
