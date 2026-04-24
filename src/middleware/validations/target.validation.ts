import { z } from "zod";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const targetTypeSchema = z
  .string()
  .transform((v) => {
    const normalized = String(v).trim().toUpperCase();
    return normalized === "FIXED" ? "FLAT" : normalized;
  })
  .refine((v) => v === "PERCENTAGE" || v === "FLAT", {
    message: "targetType must be PERCENTAGE or FLAT",
  });

export const createTargetSchema = z.object({
  body: z.object({
    userId: z
      .number({ error: "userId is required" })
      .min(1, "userId cannot be empty"),

    roleId: z
      .number({ error: "roleId is required" })
      .min(1, "roleId cannot be empty"),

    month: z.enum(MONTHS, {
      error: "month is required and must be a valid month",
    }),

    year: z.number().int().min(2000).max(2100).optional(),

    metricType: z.string().min(1).optional(),

    targetType: targetTypeSchema.optional(),
    commissionType: targetTypeSchema.optional(),

    orderTarget: z.number().positive("orderTarget must be greater than 0").optional(),

    connectionTarget: z
      .number()
      .min(0, "connectionTarget cannot be negative")
      .nullable()
      .optional(),

    myAgriInputTarget: z
      .number()
      .min(0, "myAgriInputTarget cannot be negative")
      .nullable()
      .optional(),

    myCattleFeedTarget: z
      .number()
      .min(0, "myCattleFeedTarget cannot be negative")
      .nullable()
      .optional(),

    agriInputCommission: z
      .number()
      .min(0, "agriInputCommission cannot be negative")
      .nullable()
      .optional(),

    cattleFeedCommission: z
      .number()
      .min(0, "cattleFeedCommission cannot be negative")
      .nullable()
      .optional(),

    connectionAgriInputTarget: z
      .number()
      .min(0, "connectionAgriInputTarget cannot be negative")
      .nullable()
      .optional(),

    connectionCattleFeedTarget: z
      .number()
      .min(0, "connectionCattleFeedTarget cannot be negative")
      .nullable()
      .optional(),

    target: z.number().positive("target must be greater than 0").optional(),

    achievedTarget: z
      .number()
      .min(0, "achievedTarget cannot be negative")
      .nullable()
      .optional(),

    extraPercentage: z
      .number()
      .min(0, "extraPercentage cannot be less than 0")
      .nullable()
      .optional(),

    fixedReward: z.number().min(0, "fixedReward cannot be negative").nullable().optional(),

    commission: z
      .number({ error: "commission is required" })
      .min(0, "commission cannot be less than 0")
      .optional(),

    incentiveEarned: z
      .number()
      .min(0, "incentiveEarned cannot be negative")
      .nullable()
      .optional(),
  }),
});

export const updateTargetSchema = z.object({
  params: z.object({
    id: z
      .string({ error: "id is required" })
      .refine((v) => !isNaN(Number(v)), { message: "id must be a number" }),
  }),

  body: z.object({
    userId: z
      .union([z.string(), z.number()])
      .transform((v) => String(v))
      .optional(),

    roleId: z
      .union([z.string(), z.number()])
      .transform((v) => String(v))
      .optional(),

    month: z.enum(MONTHS, { error: "Invalid month value" }).optional(),

    year: z.number().int().min(2000).max(2100).optional(),

    metricType: z.string().min(1).optional(),

    targetType: targetTypeSchema.optional(),
    commissionType: targetTypeSchema.optional(),

    orderTarget: z.number().positive("orderTarget must be greater than 0").optional(),

    connectionTarget: z
      .number()
      .min(0, "connectionTarget cannot be negative")
      .nullable()
      .optional(),

    myAgriInputTarget: z
      .number()
      .min(0, "myAgriInputTarget cannot be negative")
      .nullable()
      .optional(),

    myCattleFeedTarget: z
      .number()
      .min(0, "myCattleFeedTarget cannot be negative")
      .nullable()
      .optional(),

    agriInputCommission: z
      .number()
      .min(0, "agriInputCommission cannot be negative")
      .nullable()
      .optional(),

    cattleFeedCommission: z
      .number()
      .min(0, "cattleFeedCommission cannot be negative")
      .nullable()
      .optional(),

    connectionAgriInputTarget: z
      .number()
      .min(0, "connectionAgriInputTarget cannot be negative")
      .nullable()
      .optional(),

    connectionCattleFeedTarget: z
      .number()
      .min(0, "connectionCattleFeedTarget cannot be negative")
      .nullable()
      .optional(),

    target: z.number().positive("target must be greater than 0").optional(),

    achievedTarget: z
      .number()
      .min(0, "achievedTarget cannot be negative")
      .nullable()
      .optional(),

    extraPercentage: z
      .number()
      .min(0, "extraPercentage cannot be less than 0")
      .nullable()
      .optional(),

    commission: z
      .number()
      .min(0, "commission cannot be less than 0")
      .optional(),

    fixedReward: z
      .number()
      .min(0, "fixedReward cannot be less than 0")
      .nullable()
      .optional(),

    incentiveEarned: z
      .number()
      .min(0, "incentiveEarned cannot be negative")
      .nullable()
      .optional(),
  }),
});

export const deleteTargetSchema = z.object({
  params: z.object({
    id: z
      .string({ error: "id is required" })
      .refine((v) => !isNaN(Number(v)), { message: "id must be a number" }),
  }),
});
