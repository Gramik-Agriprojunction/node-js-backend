import { z } from "zod";

const motivationTypeEnum = z.enum(["MOTIVATION", "SALES_OVERVIEW"]);
const statusEnum = z.enum(["ACTIVE", "INACTIVE"]);

export const upsertMotivationSchema = z
  .object({
    id: z.coerce.number().int().positive().optional(),
    type: motivationTypeEnum.optional(),
    title: z.string().min(1, "title is required").max(120).optional(),
    bannerText: z.string().max(255).optional(),
    subtitle: z.string().min(1, "subtitle is required").max(255).optional(),
    icon: z.string().url("icon must be a valid url").optional(),
    image: z.string().url("image must be a valid url").optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    status: statusEnum.optional(),
  })
  .superRefine((data, ctx) => {
    const isUpdate = data.id !== undefined;

    if (!isUpdate) {
      if (!data.type) {
        ctx.addIssue({
          code: "custom",
          path: ["type"],
          message: "type is required",
        });
      }
      if (!data.title) {
        ctx.addIssue({
          code: "custom",
          path: ["title"],
          message: "title is required",
        });
      }
      if (data.type === "MOTIVATION" && !data.icon) {
        ctx.addIssue({
          code: "custom",
          path: ["icon"],
          message: "icon is required for motivation",
        });
      }
      if (data.type === "SALES_OVERVIEW") {
        if (!data.icon) {
          ctx.addIssue({
            code: "custom",
            path: ["icon"],
            message: "icon is required for sales overview",
          });
        }
        if (!data.image) {
          ctx.addIssue({
            code: "custom",
            path: ["image"],
            message: "image is required for sales overview",
          });
        }
      }
      return;
    }

    const hasAtLeastOneMutableField =
      data.type !== undefined ||
      data.title !== undefined ||
      data.bannerText !== undefined ||
      data.subtitle !== undefined ||
      data.icon !== undefined ||
      data.image !== undefined ||
      data.sortOrder !== undefined ||
      data.status !== undefined;

    if (!hasAtLeastOneMutableField) {
      ctx.addIssue({
        code: "custom",
        path: ["id"],
        message: "At least one field is required for update",
      });
    }
  });
