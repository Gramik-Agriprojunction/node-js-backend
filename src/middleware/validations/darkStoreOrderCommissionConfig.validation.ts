import { z } from "zod";

const percentField = (label: string) =>
  z.coerce
    .number({
      message: `${label} must be a number between 0 and 100`,
    })
    .min(0, `${label} cannot be negative`)
    .max(100, `${label} cannot exceed 100`);

export const darkStoreOrderCommissionUpsertSchema = z.object({
  growerCommissionPercent: percentField("Grower commission percent"),
  directOrderCommissionPercent: percentField("Direct order commission percent"),
});

export type DarkStoreOrderCommissionUpsertInput = z.infer<
  typeof darkStoreOrderCommissionUpsertSchema
>;
