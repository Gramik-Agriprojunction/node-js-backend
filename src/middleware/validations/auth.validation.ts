import { z } from "zod";

export const verifyOtpSchema = z.object({
  deviceType: z
    .string({ message: "Device type is required" })
    .min(2, "Device type must be at least 2 characters")
    .max(100, "Device type must be at most 100 characters"),

  pnsToken: z
    .string({ message: "PNS token is required" })
    .min(2, "PNS token must be at least 2 characters")
    .max(255, "PNS token must be at most 255 characters"),

  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits"),

  otp: z
    .string({ message: "OTP is required" })
    .length(5, "OTP must be exactly 5 digits")
    .regex(/^\d{5}$/, "OTP must contain only digits"),
});

export type VerifyOtpSchema = z.infer<typeof verifyOtpSchema>;

export const darkStoreLoginSchema = z.object({
  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),
});

export type DarkStoreLoginSchema = z.infer<typeof darkStoreLoginSchema>;

const trimToString = (v: unknown) =>
  v === undefined || v === null ? "" : String(v).trim();

/** Dark store verify: require mobile + OTP first (clear errors); push fields optional with safe defaults. */
export const darkStoreVerifyOtpSchema = z
  .object({
    mobile: z.preprocess(
      trimToString,
      z
        .string({ message: "Mobile number is required" })
        .min(1, "Mobile number is required")
        .length(10, "Mobile number must be exactly 10 digits")
        .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),
    ),
    otp: z.preprocess(
      trimToString,
      z
        .string({ message: "OTP is required" })
        .min(1, "OTP is required")
        .length(5, "OTP must be exactly 5 digits")
        .regex(/^\d{5}$/, "OTP must contain only digits"),
    ),
    pnsToken: z.preprocess(
      (v) => (v === undefined || v === null ? undefined : String(v).trim()),
      z.string().max(255).optional(),
    ),
    deviceType: z.preprocess(
      (v) => (v === undefined || v === null ? undefined : String(v).trim()),
      z.string().min(2).max(100).optional(),
    ),
  })
  .transform((data) => ({
    mobile: data.mobile,
    otp: data.otp,
    pnsToken:
      data.pnsToken && data.pnsToken.length > 0 ? data.pnsToken : "dark_store",
    deviceType:
      data.deviceType && data.deviceType.length >= 2 ? data.deviceType : "DARK_STORE",
  }));

export type DarkStoreVerifyOtpSchema = z.output<typeof darkStoreVerifyOtpSchema>;

export const deleteAccountSendOtpSchema = z.object({
  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),
});

export type DeleteAccountSendOtpSchema = z.infer<
  typeof deleteAccountSendOtpSchema
>;

export const deleteAccountVerifyOtpSchema = z.object({
  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),
  otp: z
    .string({ message: "OTP is required" })
    .length(5, "OTP must be exactly 5 digits")
    .regex(/^\d{5}$/, "OTP must contain only digits"),
});

export type DeleteAccountVerifyOtpSchema = z.infer<
  typeof deleteAccountVerifyOtpSchema
>;
