import { z } from "zod";

const nonEmpty = (label: string) =>
  z
    .string({ message: `${label} is required` })
    .trim()
    .min(1, `${label} is required`);

const saleLineSchema = z.object({
  product_id: z.coerce
    .number({ message: "product_id must be a number" })
    .int()
    .positive(),
  variant_id: z.coerce
    .number({ message: "variant_id must be a number" })
    .int()
    .positive(),
  price: z.coerce.number({ message: "price must be a number" }).nonnegative(),
  quantity: z.coerce
    .number({ message: "line quantity must be a number" })
    .int()
    .positive(),
  total_price: z.coerce
    .number({ message: "total_price must be a number" })
    .nonnegative(),
});

export const createCattleFeedSaleBodySchema = z
  .object({
    user_id: z.coerce
      .number({ message: "user_id must be a number" })
      .int("user_id must be an integer")
      .positive("user_id must be positive"),
    pickup_location: nonEmpty("pickup_location"),
    payment_mode: nonEmpty("payment_mode"),
    payment_status: nonEmpty("payment_status"),
    customer_name: nonEmpty("customer_name"),
    items: z
      .array(saleLineSchema)
      .min(1, "items must contain at least one line"),
  })
  .superRefine((data, ctx) => {
    data.items.forEach((item, idx) => {
      const expected = item.price * item.quantity;
      if (Math.abs(Number(item.total_price) - expected) > 0.02) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `items[${idx}]: total_price must equal price × quantity`,
          path: ["items", idx, "total_price"],
        });
      }
    });
  });

export type CreateCattleFeedSaleBody = z.infer<
  typeof createCattleFeedSaleBodySchema
>;
