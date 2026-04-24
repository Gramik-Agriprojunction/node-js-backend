import { z } from "zod";

export const createCropSchema = z.object({
  name: z
    .string({ message: "Crop name is required" })
    .min(2, "Crop name must be at least 2 characters")
    .max(100, "Crop name must be at most 100 characters"),

  status: z
    .enum(["ACTIVE", "INACTIVE"], {
      message: "Status must be ACTIVE or INACTIVE",
    })
    .optional(),

  icon: z.number({ message: "Icon must be a number" }).optional(),

  image: z.number({ message: "Image must be a number" }).optional(),

  varieties: z
    .array(
      z.object({
        name: z
          .string({ message: "Variety name is required" })
          .min(1, "Variety name cannot be empty"),

        duration: z.string({ message: "Duration must be a string" }).optional(),

        yieldPotential: z
          .number({ message: "Yield potential must be a number" })
          .optional(),

        remark: z.string({ message: "Remark must be a string" }).optional(),
      }),
      { message: "Varieties must be an array" },
    )
    .optional(),

  seasons: z
    .array(
      z.enum(["KHARIF", "RABI", "ZAID", "PERENNIAL"], {
        message: "Season must be KHARIF, RABI, ZAID or PERENNIAL",
      }),
      { message: "Seasons must be an array" },
    )
    .optional(),
});

export const updateCropSchema = z.object({
  name: z
    .string({ message: "Crop name is required" })
    .min(2, "Crop name must be at least 2 characters")
    .max(100, "Crop name must be at most 100 characters")
    .optional(),

  status: z
    .enum(["ACTIVE", "INACTIVE"], {
      message: "Status must be ACTIVE or INACTIVE",
    })
    .optional(),

  icon: z.number({ message: "Icon must be a number" }).optional(),

  image: z.number({ message: "Image must be a number" }).optional(),

  varieties: z
    .array(
      z.object({
        name: z
          .string({ message: "Variety name is required" })
          .min(1, "Variety name cannot be empty"),

        duration: z.string({ message: "Duration must be a string" }).optional(),

        yieldPotential: z
          .number({ message: "Yield potential must be a number" })
          .optional(),

        remark: z.string({ message: "Remark must be a string" }).optional(),
      }),
      { message: "Varieties must be an array" },
    )
    .optional(),

  seasons: z
    .array(
      z.enum(["KHARIF", "RABI", "ZAID", "PERENNIAL"], {
        message: "Season must be KHARIF, RABI, ZAID or PERENNIAL",
      }),
      { message: "Seasons must be an array" },
    )
    .optional(),
});

export type CreateCropBody = z.infer<typeof createCropSchema>;
export type UpdateCropBody = z.infer<typeof updateCropSchema>;
