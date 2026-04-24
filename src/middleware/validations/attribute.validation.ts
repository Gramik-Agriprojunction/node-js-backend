import { z } from "zod";

export const createAttributeSchema = z.object({
  name: z
    .string({ message: "Name is required" })
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),
});

export const createAttributeValueSchema = z.object({
  name: z
    .string({ message: "Name is required" })
    .min(1, "Name cannot be empty")
    .max(100, "Name must be at most 100 characters"),

  attributeId: z
    .union([
      z.number(),
      z.string().regex(/^\d+$/, "Attribute ID must be a number"),
    ])
    .transform((val) => Number(val))
    .pipe(
      z
        .number()
        .int("Attribute ID must be an integer")
        .positive("Attribute ID must be a positive number"),
    ),
});

export const updateAttributeSchema = createAttributeSchema.partial();
export const updateAttributeValueSchema = createAttributeValueSchema.partial();

export type CreateAttributeInput = z.infer<typeof createAttributeSchema>;
export type UpdateAttributeInput = z.infer<typeof updateAttributeSchema>;
export type CreateAttributeValueInput = z.infer<
  typeof createAttributeValueSchema
>;
export type UpdateAttributeValueInput = z.infer<
  typeof updateAttributeValueSchema
>;
