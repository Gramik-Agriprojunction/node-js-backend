import { z } from "zod";

export const updateProductStockSchema = z.object({
  product_id: z
    .string({ message: "product_id is required" })
    .min(1, "product_id is required"),
  variant_id: z
    .string({ message: "variant_id is required" })
    .min(1, "variant_id is required"),
  type: z
    .string({ message: "type is required" })
    .min(2, "type is required")
    .max(50, "type is too long"),
  // Backend will use `stock_qty` first; fallback to `qty`, then `stock`.
  stock_qty: z.string().optional(),
  qty: z.string().optional(),
  stock: z.string().optional(),
});

export type UpdateProductStockSchema = z.infer<typeof updateProductStockSchema>;

