import { z } from "zod";

const locationSchema = z.object({
  lat: z.coerce.number().optional(),
  long: z.coerce.number().optional(),

  fullAddress: z
    .string({ message: "Full address is required" })
    .min(2, "Full address must be at least 2 characters"),

  state: z
    .string({ message: "State is required" })
    .min(2, "State must be at least 2 characters"),

  district: z
    .string({ message: "District is required" })
    .min(2, "District must be at least 2 characters"),

  block: z.string().optional(),

  pin: z
    .string({ message: "PIN is required" })
    .length(6, "PIN must be exactly 6 digits")
    .regex(/^\d{6}$/, "PIN must contain only digits"),

  village: z.string().optional(),
});

const cattleCountSchema = z.object({
  cow: z.coerce.number().int().min(0).default(0),
  buffalo: z.coerce.number().int().min(0).default(0),
  goat: z.coerce.number().int().min(0).default(0),
  other: z.coerce.number().int().min(0).default(0),
});

const landSchema = z.object({
  lat: z.coerce.number().optional(),
  long: z.coerce.number().optional(),
  crop: z.string().optional(),
  sowingArea: z.coerce.number().min(0).optional(),
  area: z.coerce.number().min(0).optional(),
  totalLandArea: z.coerce.number().min(0).optional(),
});

const cropSchema = z.object({
  cropId: z.coerce
    .number()
    .int()
    .positive("Crop ID must be a positive number")
    .optional(),
  sowingDate: z.string().optional(),
  season: z.enum(["KHARIF", "RABI", "ZAID", "PERENNIAL"]).optional(),
  sowingArea: z.coerce.number().min(0).optional(),
  isCurrent: z.boolean().optional(),
  // Some clients send variety as numeric id; accept and coerce to string.
  variety: z.coerce.string().optional(),
  // Preferred: numeric varietyId (CropVariety.id) to store in UserCrop.variety_id.
  varietyId: z.coerce.number().int().positive().optional(),
  varietyIds: z.array(z.coerce.number().int().positive()).optional(),
  seedRate: z.coerce.number().min(0).optional(),
});

const cropSelectionSchema = z.object({
  cropId: z.coerce.number().int().positive("Crop ID must be a positive number"),
  sowingDate: z.string().optional(),
  season: z.enum(["KHARIF", "RABI", "ZAID", "PERENNIAL"]).optional(),
  sowingArea: z.coerce.number().min(0).optional(),
  isCurrent: z.boolean().optional(),
  // Client numeric varietyId bhej sakta hai; hum isko `variety` column (string) me store kar dete hain.
  varietyId: z.coerce.number().int().positive().optional(),
  varietyIds: z.array(z.coerce.number().int().positive()).optional(),
  // Backward compatibility: old clients variety as id/name send karte they.
  variety: z.coerce.string().optional(),
  seedRate: z.coerce.number().min(0).optional(),
});

/** `PUT /user/update-crop` — har item me `varietyId` ya `varietyIds[]` me se kam-se-kam ek hona chahiye */
const updateUserCropItemSchema = cropSelectionSchema.superRefine((data, ctx) => {
  const hasSingle =
    data.varietyId != null && Number.isFinite(Number(data.varietyId));
  const hasMany = Array.isArray(data.varietyIds) && data.varietyIds.length > 0;
  if (!hasSingle && !hasMany) {
    ctx.addIssue({
      code: "custom",
      message: "Either varietyId or varietyIds is required",
      path: ["varietyId"],
    });
  }
});

const referralSchema = z.object({
  referredBy: z.coerce.number().int().positive().optional(),
});

export const createFarmerSchema = z.object({
  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),

  name: z
    .string({ message: "Name is required" })
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),

  email: z.string().email("Invalid email address").optional(),

  source: z.enum(["APP", "PP", "TELECALLER", "AGRONOMIST", "LEADS"], {
    message: "Source must be APP, PP, TELECALLER, AGRONOMIST or LEADS",
  }),

  location: locationSchema,

  cattleCount: cattleCountSchema.optional(),

  land: landSchema.optional(),

  crops: z.array(cropSchema, { message: "Crops must be an array" }).optional(),

  referral: referralSchema.optional(),
});

export const updateFarmerSchema = z.object({
  mobile: z
    .string()
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number")
    .optional(),

  name: z
    .string()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters")
    .optional(),

  email: z.string().email("Invalid email address").optional(),

  source: z
    .enum(["APP", "PP", "TELECALLER", "AGRONOMIST", "LEADS"], {
      message: "Source must be APP, PP, TELECALLER, AGRONOMIST or LEADS",
    })
    .optional(),

  location: locationSchema.partial().optional(),

  cattleCount: cattleCountSchema.optional(),

  land: landSchema.optional(),

  crops: z.array(cropSchema, { message: "Crops must be an array" }).optional(),

  referral: referralSchema.optional(),
});

// For updating user's selected crops (UserCrop table update)
export const updateUserCropsSchema = z.object({
  crops: z
    .array(updateUserCropItemSchema, {
      message: "crops must be an array",
    })
    .min(1, "At least one crop is required"),
});

export const createFarmerBulkSchema = z.object({
  batchSize: z.coerce.number().int().min(1).max(5000).optional(),
  syncToOdoo: z.boolean().optional(),
  users: z
    .array(createFarmerSchema, { message: "users must be an array" })
    .min(1, "At least one user is required"),
});

function formScalarStringConn(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const raw = Array.isArray(v) ? v[0] : v;
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  return s === "" ? undefined : s;
}

/** POST /user/create-connection — multipart; DSO/BSO only (enforced in service). */
export const createConnectionSchema = z.preprocess(
  (raw: unknown) => {
    if (!raw || typeof raw !== "object") return raw;
    const o = raw as Record<string, unknown>;
    const next: Record<string, unknown> = { ...o };
    for (const k of [
      "user_type",
      "userType",
      "usertype",
      "mobile",
      "name",
      "address",
      "id_proof",
    ]) {
      if (k in next) next[k] = formScalarStringConn(next[k]);
    }
    const ut =
      formScalarStringConn(next.user_type) ??
      formScalarStringConn(next.userType) ??
      formScalarStringConn(next.usertype);
    if (ut != null) next.user_type = ut;
    for (const opt of ["address", "id_proof"] as const) {
      const v = formScalarStringConn(next[opt]);
      if (v === undefined) delete next[opt];
      else next[opt] = v;
    }
    return next;
  },
  z.object({
    id: z.coerce.number().int().positive().optional(),
    user_type: z.string().min(1, "user_type is required"),
    mobile: z
      .string()
      .length(10, "Mobile number must be exactly 10 digits")
      .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number")
      .optional(),
    name: z
      .string()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name must be at most 100 characters")
      .optional(),
    address: z.string().optional(),
    lat: z.coerce.number().optional(),
    long: z.coerce.number().optional(),
    id_proof: z.string().optional(),
  }).superRefine((data, ctx) => {
    if (!data.id) {
      if (!data.mobile) {
        ctx.addIssue({
          code: "custom",
          path: ["mobile"],
          message: "mobile is required",
        });
      }
      if (!data.name) {
        ctx.addIssue({
          code: "custom",
          path: ["name"],
          message: "name is required",
        });
      }
    }
  }),
);

export type UpdateFarmerInput = z.infer<typeof updateFarmerSchema>;

export type CreateFarmerInput = z.infer<typeof createFarmerSchema>;
