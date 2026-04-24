/**
 * Prisma `Location` table (`"Location"`): rows jahan `lat` + `long` dono set hon
 * aur `district` me "…Division…" ho — `pin` se `public.locations` + `districts`
 * se sahi district naam par `district` update.
 *
 * Sirf column: "Location".district
 *
 * Run: npm run fix:location-division-district
 *
 * (Alag script — `fix:addresses-division-district` par koi asar nahi.)
 */
import "dotenv/config";
import { prisma } from "../prisma";

const UPDATE_SQL = `
WITH loc_norm AS (
  SELECT
    loc.id,
    regexp_replace(trim(coalesce(loc.pin, '')), '[^0-9]', '', 'g') AS pin_digits
  FROM public."Location" AS loc
  WHERE loc.district IS NOT NULL
    AND loc.district ILIKE '%Division%'
    AND loc.lat IS NOT NULL
    AND loc.long IS NOT NULL
),
joined AS (
  SELECT
    n.id,
    d.name AS district_name
  FROM loc_norm AS n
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
UPDATE public."Location" AS loc
SET district = r.new_district
FROM resolved AS r
WHERE loc.id = r.id
  AND loc.district IS DISTINCT FROM r.new_district
`;

async function main() {
  const before = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM public."Location"
    WHERE district IS NOT NULL
      AND district ILIKE '%Division%'
      AND lat IS NOT NULL
      AND long IS NOT NULL
  `;
  console.log(
    "Location rows (Division + lat/long set) before:",
    Number(before[0]?.count ?? 0),
  );

  const updated = await prisma.$transaction(async (tx) => {
    return tx.$executeRawUnsafe(UPDATE_SQL);
  });
  console.log('Rows updated ("Location".district):', updated);

  const after = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM public."Location"
    WHERE district IS NOT NULL
      AND district ILIKE '%Division%'
      AND lat IS NOT NULL
      AND long IS NOT NULL
  `;
  console.log(
    "Remaining (still Division / no pin match in locations / bad pin):",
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
