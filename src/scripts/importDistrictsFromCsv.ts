/**
 * One-off import: root/district.csv or districts.csv -> State + districts tables.
 * No duplicate states (by name, case-insensitive) or districts (same state + name).
 *
 * Run: npx ts-node src/scripts/importDistrictsFromCsv.ts
 * Remove this file when done.
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { prisma } from "../prisma";

const CSV_CANDIDATES = ["district.csv", "districts.csv"];

function normName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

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

function parseHeader(line: string): Map<string, number> {
  const cells = parseCsvLine(line);
  const m = new Map<string, number>();
  cells.forEach((h, idx) => {
    const key = h
      .replace(/^\ufeff/, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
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
      const t = row[i].trim();
      if (t === "" || t.toUpperCase() === "NULL") {
        return null;
      }
      return t;
    }
  }
  return null;
}

function resolveCsvPath(): string {
  for (const name of CSV_CANDIDATES) {
    const p = path.join(process.cwd(), name);
    if (fs.existsSync(p)) {
      return p;
    }
  }
  throw new Error(
    `No CSV found. Add one of: ${CSV_CANDIDATES.join(", ")} at project root`,
  );
}

const stateByNorm = new Map<string, number>();
const districtKeySeen = new Set<string>();

async function findStateId(displayName: string): Promise<number | null> {
  const n = normName(displayName);
  if (!n) {
    return null;
  }
  const cached = stateByNorm.get(n);
  if (cached !== undefined) {
    return cached;
  }
  const row = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "State"
    WHERE LOWER(TRIM(name)) = ${n}
    LIMIT 1
  `;
  if (row.length > 0) {
    stateByNorm.set(n, row[0].id);
    return row[0].id;
  }
  return null;
}

async function getOrCreateState(
  displayName: string,
): Promise<{ id: number; created: boolean }> {
  const trimmed = displayName.trim().replace(/\s+/g, " ");
  const n = normName(trimmed);
  if (!n) {
    throw new Error("Empty state_name");
  }
  const existing = await findStateId(trimmed);
  if (existing !== null) {
    return { id: existing, created: false };
  }
  try {
    const created = await prisma.state.create({
      data: { name: trimmed },
    });
    stateByNorm.set(n, created.id);
    return { id: created.id, created: true };
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === "P2002") {
      const again = await findStateId(trimmed);
      if (again !== null) {
        return { id: again, created: false };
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
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM "districts"
    WHERE "state_id" = ${stateId}
      AND LOWER(TRIM(name)) = ${n}
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

async function ensureDistrict(
  stateId: number,
  displayName: string,
): Promise<{ created: boolean; duplicate: boolean }> {
  const trimmed = displayName.trim().replace(/\s+/g, " ");
  const n = normName(trimmed);
  if (!n) {
    throw new Error("Empty district_name");
  }
  const key = `${stateId}::${n}`;
  if (districtKeySeen.has(key)) {
    return { created: false, duplicate: true };
  }
  const existing = await findDistrictId(stateId, trimmed);
  if (existing !== null) {
    districtKeySeen.add(key);
    return { created: false, duplicate: true };
  }
  await prisma.$executeRaw`
    INSERT INTO "districts" ("name", "state_id")
    VALUES (${trimmed}, ${stateId})
  `;
  districtKeySeen.add(key);
  return { created: true, duplicate: false };
}

async function main(): Promise<void> {
  const csvPath = resolveCsvPath();
  console.log("Using:", csvPath);

  const stream = fs.createReadStream(csvPath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let lineNo = 0;
  let headerMap: Map<string, number> | null = null;
  let maxColIdx = 0;
  let skipped = 0;
  let statesCreated = 0;
  let districtsCreated = 0;
  let districtDuplicatesSkipped = 0;
  let rowsOk = 0;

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

    const row = parseCsvLine(line);
    if (row.length <= maxColIdx) {
      skipped += 1;
      continue;
    }

    const districtName = col(headerMap, ["district_name", "districtname"], row);
    const stateName = col(headerMap, ["state_name", "statename"], row);
    if (!districtName || !stateName) {
      skipped += 1;
      continue;
    }

    const { id: stateId, created: stateInserted } =
      await getOrCreateState(stateName);
    if (stateInserted) {
      statesCreated += 1;
    }

    const { created: distInserted, duplicate: distDup } =
      await ensureDistrict(stateId, districtName);
    if (distInserted) {
      districtsCreated += 1;
    }
    if (distDup) {
      districtDuplicatesSkipped += 1;
    }
    rowsOk += 1;
  }

  console.log("Done.", {
    csvPath,
    dataRows: rowsOk,
    skipped,
    statesCreated,
    districtsInserted: districtsCreated,
    districtRowsAlreadyPresent: districtDuplicatesSkipped,
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
