import { prisma } from "../prisma";

/**
 * All user ids created under `rootId` via `createdBy` (any depth). Excludes `rootId`.
 */
export async function collectDescendantUserIds(
  rootId: number,
): Promise<number[]> {
  const seen = new Set<number>();
  let frontier: number[] = [rootId];
  for (let depth = 0; depth < 64 && frontier.length > 0; depth++) {
    const children = await prisma.user.findMany({
      where: { createdBy: { in: frontier }, deletedAt: null },
      select: { id: true },
    });
    const next: number[] = [];
    for (const { id } of children) {
      if (!seen.has(id)) {
        seen.add(id);
        next.push(id);
      }
    }
    frontier = next;
  }
  return [...seen];
}
