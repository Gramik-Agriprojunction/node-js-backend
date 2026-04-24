import { z } from "zod";

const optionalNumber = z.preprocess(
  (v) => {
    if (v === "" || v === undefined || v === null) return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  },
  z.number().int().positive().nullable(),
);

const optionalNumberOrZero = z.preprocess(
  (v) => {
    if (v === "" || v === undefined || v === null) return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  },
  z.number().min(0).nullable(),
);

const farmerCropsArray = z.preprocess(
  (val) => {
    if (val === undefined || val === null) return [];
    if (typeof val === "string") {
      try {
        const arr = JSON.parse(val.trim());
        return Array.isArray(arr)
          ? arr.map((x: unknown) => Number(x)).filter((n) => !Number.isNaN(n) && n > 0)
          : [];
      } catch {
        return [];
      }
    }
    return Array.isArray(val)
      ? val.map((x: unknown) => Number(x)).filter((n) => !Number.isNaN(n) && n > 0)
      : [];
  },
  z.array(z.number().int().positive()),
);

const farmersEntrySchema = z.object({
  farmer_id: z.coerce.number().int().positive().optional(),
  userId: z.coerce.number().int().positive().optional(),
  farmerName: z.string().optional(),
  mobileNumber: z.string().optional(),
  land: z.string().optional(),
  attendance: z.string().optional(),
  avgCattle: optionalNumberOrZero,
});

const farmersArraySchema = z.preprocess(
  (val) => {
    if (val === undefined || val === null || val === "") return undefined;
    if (typeof val === "string") {
      try {
        const arr = JSON.parse(String(val).trim());
        return Array.isArray(arr) ? arr : undefined;
      } catch {
        return undefined;
      }
    }
    return Array.isArray(val) ? val : undefined;
  },
  z.array(farmersEntrySchema).optional(),
);

/** Body key `farmerIds` e.g. Text `[2,3]` — farmer user IDs for attendance rows. */
const farmerIdsSchema = z.preprocess(
  (val) => {
    if (val === undefined || val === null || val === "") return undefined;
    if (typeof val === "string") {
      try {
        const arr = JSON.parse(String(val).trim());
        if (!Array.isArray(arr)) return undefined;
        return arr
          .map((x: unknown) => Number(x))
          .filter((n) => !Number.isNaN(n) && n > 0);
      } catch {
        return [];
      }
    }
    if (Array.isArray(val)) {
      return val
        .map((x: unknown) => Number(x))
        .filter((n) => !Number.isNaN(n) && n > 0);
    }
    return undefined;
  },
  z.array(z.number().int().positive()).optional(),
);

/** Base shape without refinements — Zod v4 forbids `.partial()` on schemas that use `.superRefine()`. */
const meetingBodySchema = z.object({
  meetingId: z.preprocess(
    (v) =>
      v === "" || v === undefined || v === null ? undefined : Number(v),
    z.number().int().positive().optional(),
  ),
  date: z.preprocess(
    (v) => (v === "" || v === undefined ? undefined : v),
    z.string().min(1).optional(),
  ),
  primaryAgendaId: optionalNumber,
  meetingTypeId: optionalNumber,
  associateCentreId: optionalNumber,
  farmerCrops: farmerCropsArray.optional(),
  pincode: z.string().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  block: z.string().optional(),
  village: z.string().optional(),
  meetingImages: z.array(z.string()).optional(),
  compProductsId: optionalNumber,
  avgCattle: optionalNumberOrZero,
  /** Form-data key; stored on `Meeting.status` as COMPLETE | PENDING */
  meeting_status: z
    .string()
    .optional()
    .transform((s) => {
      if (s == null || s === "") return undefined;
      const lower = s.trim().toLowerCase();
      if (lower === "complete" || lower === "completed") return "COMPLETE";
      if (lower === "pending") return "PENDING";
      return undefined;
    }),
  farmers: farmersArraySchema,
  farmerIds: farmerIdsSchema,
});

export const createMeetingSchema = meetingBodySchema.superRefine(
  (data, ctx) => {
    if (data.meetingId == null) {
      if (!data.date) {
        ctx.addIssue({
          code: "custom",
          message: "Date is required",
          path: ["date"],
        });
      }
      if (data.meetingTypeId == null) {
        ctx.addIssue({
          code: "custom",
          message: "Meeting type is required",
          path: ["meetingTypeId"],
        });
      }
      if (data.associateCentreId == null) {
        ctx.addIssue({
          code: "custom",
          message: "Associate centre is required",
          path: ["associateCentreId"],
        });
      }
    }
  },
);

export type CreateMeetingBody = z.infer<typeof createMeetingSchema>;

export const updateMeetingSchema = meetingBodySchema.partial();
export type UpdateMeetingBody = z.infer<typeof updateMeetingSchema>;
