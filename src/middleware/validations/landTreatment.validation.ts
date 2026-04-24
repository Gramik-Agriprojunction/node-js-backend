import { z } from "zod";

const toOptionalNumber = (val: unknown) => {
  if (val === "" || val === null || val === undefined) return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
};

const toRequiredNumber = (field: string) =>
  z.preprocess((v) => {
    if (v === "" || v === null || v === undefined) return undefined;
    return Number(v);
  }, z.number().refine((n) => Number.isFinite(n), { message: `${field} is required` }));

export const createOrUpdateLandTreatmentSchema = z.object({
  demoId: z.preprocess(toOptionalNumber, z.number().int().positive().optional()),

  farmerName: z.string().min(1, "farmerName is required"),
  farmerMobile: z.string().min(6, "farmerMobile is required"),

  totalLandArea: z.string().min(1, "totalLandArea is required"),
  treatedLandArea: z.string().min(1, "treatedLandArea is required"),

  productId: toRequiredNumber("productId"),
  cropId: toRequiredNumber("cropId"),

  dateOfSowing: z.string().min(1, "dateOfSowing is required"),
  noOfDays: z.preprocess(toOptionalNumber, z.number().int().min(0).optional()),

  initialLandValues: z.string().min(1, "initialLandValues is required"),
});

export type CreateOrUpdateLandTreatmentBody = z.infer<
  typeof createOrUpdateLandTreatmentSchema
>;

export const addLandTreatmentObservationSchema = z.object({
  observationDay: toRequiredNumber("observationDay"),
  observationDate: z.string().min(1, "observationDate is required"),
  observationNotes: z.string().optional(),
  fruit: z.preprocess(toOptionalNumber, z.number().int().min(0).optional()),
  seeds: z.preprocess(toOptionalNumber, z.number().int().min(0).optional()),
  flower: z.preprocess(toOptionalNumber, z.number().int().min(0).optional()),
  core: z.preprocess(toOptionalNumber, z.number().int().min(0).optional()),
});

export type AddLandTreatmentObservationBody = z.infer<
  typeof addLandTreatmentObservationSchema
>;

