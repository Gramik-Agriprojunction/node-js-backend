import { z } from "zod";

export const createSubCategorySchema = z.object({
  name: z
    .string({ error: "Name is required" })
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),

  status: z.enum(["ACTIVE", "INACTIVE"]).optional().default("ACTIVE"),
  metaTitle: z.string().max(160).optional(),
  description: z.string().optional(),
  keywords: z.string().optional(),
  categoryId: z
    .number({ error: "Category Id is required" })
    .int()
    .positive("Category ID must be a positive integer"),
});

export const updateSubCategorySchema = createSubCategorySchema.partial();

export type CreateSubCategoryInput = z.infer<typeof createSubCategorySchema>;
export type UpdateSubCategoryInput = z.infer<typeof updateSubCategorySchema>;
