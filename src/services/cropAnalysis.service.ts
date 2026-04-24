import { prisma } from "../prisma";
import {
  getImageUrl,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
} from "../config/helper";
import path from "path";
import AWS from "aws-sdk";

type IncomingMessage = {
  id: string;
  sender: "user" | "bot";
  text?: string | null;
  type?: string | null;
  uri?: string | null;
  [key: string]: any;
};

const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

export const uploadCropAnalysisImageToS3 = async (
  file: Express.Multer.File,
): Promise<string> => {
  const timestamp = Date.now();
  const ext = path.extname(file.originalname) || ".jpg";
  const safeBase = path
    .parse(file.originalname)
    .name.replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  const key = `uploads/crop_analysis/${timestamp}_${safeBase}${ext}`;

  const result = await s3
    .upload({
      Bucket: process.env.AWS_BUCKET as string,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
    })
    .promise();

  return result.Location;
};

export const storeCropAnalysisMessages = async (
  userId: number,
  messages: IncomingMessage[],
) => {
  const transactionResult = await prisma.$transaction(async (tx) => {
    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: { coin: true },
    });

    let updatedCoin: number | null = currentUser?.coin ?? null;

    if (currentUser && currentUser.coin !== 0) {
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          coin: {
            decrement: 10,
          },
        },
        select: { coin: true },
      });
      updatedCoin = updatedUser.coin;
    }

    for (const [index, msg] of messages.entries()) {
      // Always create a new row instead of updating existing external_id.
      const uniqueExternalId = `${msg.id}_${Date.now()}_${index}`;
      const responsePayload =
        (msg as any)?.response !== undefined ? (msg as any).response : msg;

      await tx.botConversation.create({
        data: {
          externalId: uniqueExternalId,
          sender: msg.sender,
          text: msg.text ?? null,
          type: msg.type ?? null,
          uri: msg.uri ?? null,
          response: responsePayload as any,
          formerId: userId,
        },
      });
    }

    return { updatedCoin };
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      gramik_coin: transactionResult.updatedCoin,
    },
    msg: "Messages saved successfully.",
  };
};

export const getAllCropAnalysisConversation = async (userId: number) => {
  const [conversations, user] = await Promise.all([
    prisma.botConversation.findMany({
      where: { formerId: userId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        externalId: true,
        sender: true,
        text: true,
        type: true,
        uri: true,
        response: true,
      },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { coin: true },
    }),
  ]);

  const data = conversations.map((conv) => ({
    id: conv.id,
    external_id: conv.externalId,
    sender: conv.sender,
    text: conv.text,
    type: conv.type,
    uri: conv.uri,
    response: conv.response,
  }));

  return {
    status: true,
    statusCode: 200,
    data: {
      data,
      gramik_coin: user?.coin ?? 0,
      number: APP_SUPPORT_PHONE,
      whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
    },
    msg: "Conversation retrived",
  };
};

export const getCropAnalysisProductsOfDisease = async (userId: number) => {
  const [wishlistRows, products] = await Promise.all([
    prisma.wishlist.findMany({
      where: { userId },
      select: { productId: true },
    }),
    prisma.product.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        price: true,
        discount: true,
        dosage: true,
        formulation: true,
        brandId: true,
        brand: {
          select: {
            name: true,
          },
        },
        category: {
          select: {
            name: true,
          },
        },
        thumbnail: {
          select: {
            file: true,
          },
        },
        variants: {
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: {
                  select: { name: true },
                },
              },
            },
            locationPrices: {
              select: {
                sellerPrice: true,
                farmerPrice: true,
              },
              take: 1,
              orderBy: { id: "asc" },
            },
          },
        },
      },
    }),
  ]);

  const wishlistProductIds = new Set(wishlistRows.map((row) => row.productId));

  const mapped = products.map((product) => {
    const variants = product.variants.map((v: any) => {
      const loc = v.locationPrices?.[0];
      const unit =
        v.variantValues
          ?.map((vv: any) => vv.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        v.sku ||
        "";

      return {
        variantId: v.id,
        unit: unit || null,
        sellerPrice: loc?.sellerPrice ?? null,
        originalPrice: loc?.farmerPrice ?? loc?.sellerPrice ?? null,
      };
    });

    const lowestVariant =
      variants.reduce((min: any, current: any) => {
        const minPrice = Number(
          min?.sellerPrice ?? min?.originalPrice ?? Number.POSITIVE_INFINITY,
        );
        const currentPrice = Number(
          current?.sellerPrice ??
            current?.originalPrice ??
            Number.POSITIVE_INFINITY,
        );
        return currentPrice < minPrice ? current : min;
      }, variants[0]) ?? null;

    const lowestVariantPrice =
      lowestVariant?.sellerPrice ??
      lowestVariant?.originalPrice ??
      Math.max(0, Number(product.price ?? 0) - Number(product.discount ?? 0));

    return {
      id: product.id,
      name: product.name,
      use: product.category?.name ?? "Not specified",
      diseases: ["patti murjhane ki samasya", "fungal infection"],
      crop: ["gehu", "dhaan"],
      dosage: product.dosage ?? "Not specified",
      application_method: product.formulation ?? "Not specified",
      selling_price: lowestVariantPrice,
      image: getImageUrl(product.thumbnail?.file ?? null, true),
      wishlist: wishlistProductIds.has(product.id),
      brand_name: product.brand?.name ?? "Not specified",
      variant_id: lowestVariant?.variantId ?? null,
      variant_name: lowestVariant?.unit ?? null,
      variant: lowestVariant,
      variants,
      priority: 1,
    };
  });

  const uniqueByName = Array.from(
    new Map(mapped.map((item) => [item.name.toLowerCase(), item])).values(),
  );

  return {
    status: true,
    statusCode: 200,
    data: uniqueByName,
    msg: "Products of Disease Retrieved",
  };
};
