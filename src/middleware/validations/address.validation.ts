import { z } from "zod";

export const createAddressSchema = z.object({
  fullName: z
    .string({ message: "Full name is required" })
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be at most 100 characters"),

  mobile: z
    .string({ message: "Mobile number is required" })
    .length(10, "Mobile number must be exactly 10 digits")
    .regex(/^[6-9]\d{9}$/, "Enter a valid Indian mobile number"),

  address: z
    .string({ message: "Address is required" })
    .min(5, "Address must be at least 5 characters"),

  lat: z.coerce.number().optional(),
  long: z.coerce.number().optional(),

  city: z.string().optional(),
  stateName: z.string().optional(),
  state_name: z.string().optional(),
  pinCode: z.string().optional(),
  pin_code: z.string().optional(),
  landMark: z.string().optional(),
  land_mark: z.string().optional(),
  village: z.string().optional(),
  district: z.string().optional(),
  block: z.string().optional(),
  isDefault: z.boolean().default(false),
  userId: z.coerce.number().optional(),
  user_id: z.coerce.number().optional(),
});

export const updateAddressSchema = createAddressSchema.partial();
