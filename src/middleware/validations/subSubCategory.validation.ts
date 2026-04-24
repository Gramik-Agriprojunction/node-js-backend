import { z } from "zod";

export const createSubSubCategorySchema = z.object({
  name: z
    .string({ error: "Name is required" })
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional().default("ACTIVE"),
  metaTitle: z.string().max(160).optional(),
  description: z.string().optional(),
  keywords: z.string().optional(),
  subCategoryId: z
    .number({ error: "Sub category Id is required" })
    .int()
    .positive("SubCategory ID must be a positive integer"),
});

export const updateSubSubCategorySchema = createSubSubCategorySchema.partial();

export type CreateSubSubCategoryInput = z.infer<
  typeof createSubSubCategorySchema
>;
export type UpdateSubSubCategoryInput = z.infer<
  typeof updateSubSubCategorySchema
>;
