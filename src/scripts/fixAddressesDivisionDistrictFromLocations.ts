/**
 * addresses.district me jo "…Division…" values hain, unhe pincode se
 * locations + districts master se canonical district name par update karta hai.
 *
 * Sirf column: addresses.district
 *
 * Run: npm run fix:addresses-division-district
 */
import "dotenv/config";
import { prisma } from "../prisma";

const UPDATE_SQL = `
WITH addr_norm AS (
  SELECT
    a.id,
    regexp_replace(trim(a.pin_code), '[^0-9]', '', 'g') AS pin_digits
  FROM public.addresses AS a
  WHERE a.district IS NOT NULL
    AND a.district ILIKE '%Division%'
),
joined AS (
  SELECT
    n.id,
    d.name AS district_name
  FROM addr_norm AS n
  INNER JOIN public.locations AS l
    ON l.pincode = n.pin_digits::integer
  INNER JOIN public.districts AS d
    ON d.id = l.district_id
  WHERE n.pin_digits ~ '^[0-9]{6}$'
),
resolved AS (
  SELECT
    id,
    MIN(district_name) AS new_district
  FROM joined
  GROUP BY id
)
UPDATE public.addresses AS a
SET district = r.new_district
FROM resolved AS r
WHERE a.id = r.id
  AND a.district IS DISTINCT FROM r.new_district
`;

async function main() {
  const before = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM public.addresses
    WHERE district IS NOT NULL
      AND district ILIKE '%Division%'
  `;
  console.log(
    "Addresses with district ILIKE '%Division%' (before):",
    Number(before[0]?.count ?? 0),
  );

  const updated = await prisma.$transaction(async (tx) => {
    return tx.$executeRawUnsafe(UPDATE_SQL);
  });
  console.log("Rows updated (district column changed):", updated);

  const after = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM public.addresses
    WHERE district IS NOT NULL
      AND district ILIKE '%Division%'
  `;
  console.log(
    "Remaining (still Division / no locations match / bad pin):",
    Number(after[0]?.count ?? 0),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
