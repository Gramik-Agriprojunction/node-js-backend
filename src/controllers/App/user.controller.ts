import { Request, Response, NextFunction } from "express";
import * as authService from "../../services/auth.service";
import { getMyCropsDataService } from "../../services/userCrops.service";
import {
  updateLoggedInUserDppProfile,
  createConnectionUserService,
  upsertUserLocation,
  getLoggedInUserDppViewService,
} from "../../services/userProfile.service";
import { reverseGeocode } from "../../services/userProfile.service";
import { getDarkStoreInventoryService } from "../../services/darkStoreInventory.service";
import { getDarkStoreProductSearchService } from "../../services/darkStoreProductSearch.service";
import { getDarkStoreProfileService } from "../../services/darkStoreProfile.service";
import {
  apiResponse,
  getImageUrl,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
  DR_KRANTI_NAME,
} from "../../config/helper";
import { prisma } from "../../prisma";
import { getWishlistedProductIdSet } from "../../services/wishlist.service";
import { getGovernmentSchemesForApp } from "../../services/scheme.service";
import {
  resolveAppUserStateId,
  productWhereHasVariantInState,
  listingLocationPriceWhere,
} from "../../services/products.service";
import { getAddressDetailFromMappls } from "../../services/mappls/mapplsLocationVerification.service";

export const createFarmerController = async (
  req: any,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    req.body = {
      ...req.body,
      userId: req?.user?.userId,
      createdBy: req?.user?.userId,
    };
    const result = await authService.createFarmer(req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateFarmer = async (req: any, res: Response) => {
  try {
    req.body = { ...req.body, userId: req?.user?.userId };
    const id = req?.user?.userId;
    const result = await authService.updateFarmers(Number(id), req.body, {
      syncToOdoo: true,
    });
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateUserById = async (req: any, res: Response) => {
  try {
    const id = req.params?.id;
    if (!id) {
      apiResponse(res, 400, null, "User id is required");
      return;
    }
    req.body = { ...req.body, createdBy: req?.user?.userId };
    const result = await authService.updateFarmers(Number(id), req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const deletePPFarmerById = async (req: any, res: Response) => {
  try {
    const loginUserId = req?.user?.userId;
    const id = Number(req.params?.id);

    if (!loginUserId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    if (!id || Number.isNaN(id)) {
      apiResponse(res, 400, null, "Valid user id is required");
      return;
    }

    const farmer = await prisma.user.findFirst({
      where: {
        id,
        createdBy: Number(loginUserId),
        deletedAt: null,
      },
      select: { id: true },
    });

    if (!farmer) {
      apiResponse(res, 404, null, "Farmer not found");
      return;
    }

    await authService.deleteUser(id);
    apiResponse(res, 200, null, "Farmer deleted successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteAccount = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const existing = await prisma.user.findFirst({
      where: { id: Number(userId), deletedAt: null },
      select: { id: true },
    });

    if (!existing) {
      apiResponse(res, 404, null, "Account not found");
      return;
    }

    await authService.deleteUser(Number(userId));
    apiResponse(res, 200, null, "Account deleted successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const switchUser = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const existing = await prisma.user.findFirst({
      where: { id: Number(userId), deletedAt: null },
      select: { id: true },
    });

    if (!existing) {
      apiResponse(res, 404, null, "Account not found");
      return;
    }

    await authService.switchUser(Number(userId), req.body);
    apiResponse(res, 200, null, "User switched successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const findAll = async (req: any, res: Response) => {
  try {
    const params = { ...req.query, userId: req?.user?.userId };
    const result = await authService.findAllFarmer(params);
    apiResponse(res, 200, result, "User lists");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getFarmerDetail = async (req: any, res: Response) => {
  try {
    const loginUserId = req?.user?.userId;
    const requestedIdRaw = req?.query?.id;
    const requestedId =
      requestedIdRaw !== undefined &&
      requestedIdRaw !== null &&
      requestedIdRaw !== ""
        ? Number(requestedIdRaw)
        : undefined;
    const result = await authService.getFarmerDetailService(
      Number(loginUserId),
      requestedId,
    );
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDashboard = async (req: any, res: Response) => {
  try {
    const { lat, long } = req.query;
    const userId = req.user?.userId;

    const geolat = lat !== undefined ? Number(lat) : undefined;
    const geolong = long !== undefined ? Number(long) : undefined;

    if (
      userId &&
      geolat !== undefined &&
      geolong !== undefined &&
      Number.isFinite(geolat) &&
      Number.isFinite(geolong)
    ) {
      const existingUserLocation = await prisma.user.findUnique({
        where: { id: Number(userId) },
        select: { location: { select: { state: true } } },
      });
      const hasState = Boolean(
        String(existingUserLocation?.location?.state ?? "").trim(),
      );
      const geo = !hasState
        ? await reverseGeocode(geolat, geolong as number)
        : null;

      await upsertUserLocation({
        userId: Number(userId),
        lat: geolat,
        long: geolong,
        state: !hasState ? (geo?.state ?? undefined) : undefined,
      });
    }

    const result = await authService.getDashboardDataService(userId, lat, long);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getLoginTips = async (_req: any, res: Response) => {
  const LOGIN_SLIDER_TEXTS = [
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Healthy crops start with right nutrition.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "AI-powered crop & cattle disease detection.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Get crop health alerts and advisories.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Track your orders in real time.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Join Gramik Community and share farming.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Best practices at every crop stage.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Stronger roots, greener fields.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Boost harvest with trusted inputs.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Protect crops early from pests.",
    },
    {
      icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773764003331_image_%285%29.webp",
      text: "Support from seed to harvest.",
    },
  ];

  apiResponse(res, 200, LOGIN_SLIDER_TEXTS, "Login tips fetched successfully");
};

export const getGovernmentSchemes = async (_req: any, res: Response) => {
  const data = {
    heading: "Sarkari Yojana",
    subtitle: "Aapke liye upyogi sarkari yojana",
    sections: [
      {
        title: "Lokpriya Yojana",
        items: [
          {
            id: 2,
            title: "PM Fasal Bima Yojana",
            description: "Fasal kharab hone par insurance suraksha",
            benefit: "Benefit 80% तक मुआवजा",
            schemeUrl: "https://www.google.com/",
            icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762158638_image_%282%29.webp",
            videoUrl: "https://www.youtube.com/watch?v=W5jwxT4qHb0",
            //  videoType:"YOUTUBE",
          },
          {
            id: 3,
            title: "Kisan Credit Card",
            description: "Kheti ke liye sasta loan",
            benefit: "Interest 4% तक",
            schemeUrl: "https://www.google.com/",
            icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762158638_image_%282%29.webp",
            videoUrl: "https://www.youtube.com/watch?v=W5jwxT4qHb0",
            // videoType:"YOUTUBE",
          },
          {
            id: 4,
            title: "PM Kusum Solar Pump",
            description: "Solar pump par subsidy",
            benefit: "Subsidy 60% तक",
            schemeUrl: "https://www.google.com/",
            icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762158638_image_%282%29.webp",
            videoUrl: "https://www.youtube.com/watch?v=W5jwxT4qHb0",
            // videoType:"YOUTUBE",
          },
        ],
      },
      {
        key: "important",
        title: "Aapke liye mahatvapurna",
        items: [
          {
            id: 1,
            title: "PM Kisan Samman Nidhi",
            benefit: "₹6000 सालाना सहायता",
            description:
              "Har chhote aur madhyam kisan ko ₹2000 ki 3 kist milti hai.",
            schemeUrl: "https://www.google.com/",
            icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762158638_image_%282%29.webp",
            videoUrl: "https://www.youtube.com/watch?v=W5jwxT4qHb0",
            // videoType:"YOUTUBE",
            applyRequirements: {
              title: "Apply karne ke liye kya chahiye",
              items: [
                { id: 1, title: "Aadhaar Card", subtitle: "आधार कार्ड" },
                { id: 2, title: "Bank Passbook", subtitle: null },
                { id: 3, title: "Land Record (Khatauni)", subtitle: null },
                { id: 4, title: "Mobile Number", subtitle: null },
              ],
            },
            video: {
              title: "PM Kisan ka paisa kaise mile",
              tag: "PM KISAN",
              duration: "2 min",
              videoUrl: "https://www.youtube.com/watch?v=W5jwxT4qHb0",
              schemeUrl: "https://www.google.com/",
              // videoType:"YOUTUBE",
            },
          },
        ],
      },
    ],
    krishiSaathi: {
      name: DR_KRANTI_NAME,
      contact: APP_SUPPORT_PHONE,
      whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
    },
  };

  apiResponse(res, 200, data, "Government schemes fetched successfully");
};

export const getAamdaniDetails = async (_req: any, res: Response) => {
  const data = {
    header: {
      title: "Aamdani",
      subtitle: "Gramik Peer Partner – gaon ka bhavishya",
    },
    hero: {
      iconLibrary: "materialCommunity",
      iconName: "sprout",
      title: "Gramik के साथ बदलिये अपना और अपने गाँव का भविष्य",
      subtitle: "Peer Partner बनिए – घर बैठे कमाई का नया रास्ता खोलिए",
    },
    identitySection: {
      banner: {
        iconLibrary: "materialCommunity",
        iconName: "account-badge-outline",
        title: "आपकी पहचान क्या होगी?",
      },
      card: {
        intro: "आप सिर्फ एक Partner नहीं होंगे … आप बनेंगे अपने गाँव के:",
        bullets: [
          { leading: "check", text: "Krishi Salahkaar (कृषि सलाहकार)" },
          { leading: "check", text: "Farmers ke Trusted Guide" },
          { leading: "check", text: "Income Creator for Your Family" },
        ],
      },
    },
    incomeModelSection: {
      banner: {
        iconLibrary: "materialCommunity",
        iconName: "cash-plus",
        title: "कमाई का आसान और मजबूत मॉडल",
      },
      steps: [
        {
          stepNumber: 1,
          heading: "Farmer जोड़ो – तुरंत कमाओ",
          description: "अपने गाँव के किसानों को Gramik से जोड़िए",
          priceLine: "₹5 प्रति किसान",
          footnote: "अगर आपने 500 किसानों को जोड़ा: ₹5 × 500 = ₹2,500",
        },
        {
          stepNumber: 2,
          heading: "Order लगवाओ – हर महीने कमाओ",
          description: "जब आपके जुड़े किसान Gramik से सामान खरीदेंगे:",
          lines: [
            "• Private Label (PL) → 5% Commission",
            "• Non-PL (NPL) → 2.5% Commission",
          ],
        },
      ],
    },
    earningsExampleSection: {
      banner: {
        iconLibrary: "materialCommunity",
        iconName: "calculator-outline",
        title: "कमाई का उदाहरण",
      },
      assumption:
        "मान लीजिए: 500 किसान जोड़े, 50 ने ऑर्डर किया, हर ऑर्डर ₹1,500",
      exampleRows: [
        { label: "Total Order Value", value: "50 × ₹1,500 = ₹75,000" },
        { label: "आपकी कमाई (PL 5%)", value: "₹75,000 × 5% = ₹3,750" },
      ],
      totalRows: [
        { label: "Farmer Onboarding", amount: "₹2,500", variant: "normal" },
        { label: "Order Commission", amount: "₹3,500+", variant: "normal" },
        { label: "Total", amount: "₹6,000+ / Month", variant: "emphasis" },
      ],
    },
    growthHighlights: {
      iconLibrary: "materialCommunity",
      iconName: "rocket-launch-outline",
      title: "और ये तो बस शुरुआत है…",
      bullets: [
        {
          leading: "check",
          text: "जितने ज्यादा किसान जोड़ेंगे → उतनी ज्यादा कमाई",
        },
        { leading: "check", text: "जितने ज्यादा ऑर्डर → उतना बड़ा Commission" },
        { leading: "check", text: "धीरे-धीरे आप बनेंगे गाँव के Leader" },
      ],
    },
    recognitionSection: {
      banner: {
        iconLibrary: "ionicons",
        iconName: "gift-outline",
        title: "सिर्फ कमाई ही नहीं … सम्मान भी",
      },
      items: [
        { emoji: "✨", text: "गाँव में पहचान" },
        { emoji: "✨", text: "किसानों का भरोसा" },
        { emoji: "✨", text: "Gramik की तरफ से Rewards & Upliftment" },
        { emoji: "✨", text: "खुद का नेटवर्क और प्रभाव" },
      ],
    },
    mission: {
      iconLibrary: "materialCommunity",
      iconName: "heart-outline",
      title: "Gramik का मिशन",
      quote:
        '"हर किसान तक सही सलाह और सही उत्पाद पहुँचाना और गाँव के युवाओं को आत्मनिर्भर बनाना।"',
    },
    closingCta: {
      title: "अब फैसला आपका है",
      paragraphs: [
        "क्यों आप सिर्फ नौकरी ढूँढेंगे … या अपने गाँव में खुद अवसर बनाएंगे?",
        "क्यों आप सिर्फ कमाएंगे … या दूसरों को भी कमाने में मदद करेंगे?",
      ],
    },
    primaryAction: {
      label: "Apply Karein",
      iconLibrary: "materialCommunity",
      iconName: "file-document-edit-outline",
      navigateTo: "DPP",
    },
  };

  return res.status(200).json(data);
};

export const updateDppProfile = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const lat = req.body?.lat !== undefined ? Number(req.body.lat) : undefined;
    const long =
      req.body?.long !== undefined ? Number(req.body.long) : undefined;

    const result = await updateLoggedInUserDppProfile({
      userId: Number(userId),
      name: req.body?.name,
      address: req.body?.address,
      lat,
      long,
      idProofUrl: req.body?.id_proof,
      idProofFile: req.file,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const createConnection = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const lat = req.body?.lat !== undefined ? Number(req.body.lat) : undefined;
    const long =
      req.body?.long !== undefined ? Number(req.body.long) : undefined;

    const result = await createConnectionUserService({
      actorUserId: Number(userId),
      id: req.body?.id !== undefined ? Number(req.body.id) : undefined,
      userType: String(req.body?.user_type ?? ""),
      mobile: req.body?.mobile != null ? String(req.body.mobile) : undefined,
      name: req.body?.name != null ? String(req.body.name) : undefined,
      address: req.body?.address,
      lat,
      long,
      idProofUrl: req.body?.id_proof,
      idProofFile: req.file,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDppProfileView = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const result = await getLoggedInUserDppViewService(Number(userId));
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateLocation = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const latRaw = req.body?.lat;
    const longRaw = req.body?.long;

    if (latRaw === undefined || longRaw === undefined) {
      return apiResponse(res, 400, null, "lat and long are required");
    }

    const lat = Number(latRaw);
    const long = Number(longRaw);

    if (!Number.isFinite(lat) || !Number.isFinite(long)) {
      return apiResponse(res, 400, null, "Invalid lat/long");
    }

    const existingUserLocation = await prisma.user.findUnique({
      where: { id: Number(userId) },
      select: { location: { select: { state: true } } },
    });
    const hasState = Boolean(
      String(existingUserLocation?.location?.state ?? "").trim(),
    );
    const geo = !hasState ? await reverseGeocode(lat, long as number) : null;

    const result = await upsertUserLocation({
      userId: Number(userId),
      lat,
      long,
      state: !hasState ? (geo?.state ?? undefined) : undefined,
    });

    return apiResponse(res, result.statusCode, null, result.msg);
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getUserLocation = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const user = await prisma.user.findUnique({
      where: { id: Number(userId) },
      include: { location: true },
    });

    if (!user) {
      return apiResponse(res, 404, null, "User not found");
    }

    return apiResponse(res, 200, user.location ?? null, "Location fetched");
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAddressDetail = async (req: any, res: Response) => {
  try {
    const rawPincode = String(req?.body?.pincode ?? "").trim();
    const pincode = rawPincode.replace(/\D/g, "");
    if (!pincode) {
      return apiResponse(res, 400, null, "pincode is required");
    }

    const latRaw = req?.body?.lat;
    const lngRaw = req?.body?.long;
    const latitude = Number(latRaw);
    const longitude = Number(lngRaw);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return apiResponse(
        res,
        400,
        null,
        "latitude and longitude are required and must be numbers",
      );
    }
    if (
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return apiResponse(res, 400, null, "invalid latitude or longitude range");
    }

    const data = await getAddressDetailFromMappls({
      latitude,
      longitude,
      pincode,
    });

    return apiResponse(res, 200, data, "Address detail");
  } catch (err: any) {
    const msg =
      typeof err?.message === "string" && err.message
        ? err.message
        : "Internal server error";
    const statusCode =
      msg.includes("credentials missing") || msg.includes("Mappls credentials")
        ? 503
        : 500;
    return apiResponse(res, statusCode, null, msg);
  }
};

export const getPostOfficeByPincode = async (req: any, res: Response) => {
  try {
    const rawPincode = String(req?.body?.pincode ?? "").trim();
    const pincode = rawPincode.replace(/\D/g, "");
    if (!pincode) {
      return apiResponse(res, 400, null, "pincode is required");
    }

    const pincodeInt = parseInt(pincode, 10);
    if (!Number.isFinite(pincodeInt)) {
      return apiResponse(res, 400, null, "invalid pincode");
    }

    const rows = await prisma.postOffice.findMany({
      where: { pincode: pincodeInt },
      select: {
        id: true,
        postOfficeName: true,
        pincode: true,
        taluka: true,
        district: { select: { name: true } },
        state: { select: { name: true } },
      },
      orderBy: { id: "asc" },
    });

    const dataMap = new Map<
      string,
      {
        id: number;
        post_office_name: string;
        pincode: string;
        state: string;
        district: string;
        taluka: string;
      }
    >();

    for (const row of rows) {
      const postOfficeName = row.postOfficeName?.trim() || "Unknown";
      const state = row.state?.name?.trim() || "Unknown";
      const district = row.district?.name?.trim() || "Unknown";
      const taluka = row.taluka?.trim() || "Unknown";
      const rowPincode = String(row.pincode);
      const dedupeKey = [
        postOfficeName.toLowerCase(),
        rowPincode,
        state.toLowerCase(),
        district.toLowerCase(),
        taluka.toLowerCase(),
      ].join("::");

      if (!dataMap.has(dedupeKey)) {
        dataMap.set(dedupeKey, {
          id: row.id,
          post_office_name: postOfficeName,
          pincode: rowPincode,
          state,
          district,
          taluka,
        });
      }
    }

    const data = [...dataMap.values()];

    if (data.length === 0) {
      data.push({
        id: 0,
        post_office_name: "Other",
        pincode,
        state: "",
        district: "",
        taluka: "",
      });
    }

    return apiResponse(res, 200, data, "Post Office Data");
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getMyCropScreen = async (req: any, res: Response) => {
  const DEFAULT_CROP_ICON =
    "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1774174828577_wheat.webp";
  const userId = req?.user?.userId;

  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
    },
    include: {
      location: true,
      land: true,
      referral: true,
      userCrops: {
        orderBy: [{ isCurrent: "desc" }, { id: "desc" }],
        include: {
          crop: {
            include: {
              icon: { select: { file: true } },
              image: { select: { file: true } },
            },
          },
          selectedVarieties: {
            include: {
              variety: {
                select: { id: true, name: true },
              },
            },
          },
          land: true,
        },
      },
    },
  });

  if (!user) {
    return apiResponse(res, 404, null, "User not found");
  }

  const userCropsWithStage = await Promise.all(
    (user?.userCrops ?? []).map(async (userCrop) => {
      let currentStage = null;
      let dat = 0;
      let varietyRecord = null;
      if (userCrop.varietyId) {
        varietyRecord = await prisma.cropVariety.findFirst({
          where: { id: userCrop.varietyId, cropId: userCrop.cropId },
        });
      }
      if (!varietyRecord && userCrop.variety) {
        const varietyAsNumber = Number(userCrop.variety);
        varietyRecord = await prisma.cropVariety.findFirst({
          where: {
            cropId: userCrop.cropId,
            OR: [
              ...(isNaN(varietyAsNumber) ? [] : [{ id: varietyAsNumber }]),
              { name: userCrop.variety },
            ],
          },
        });
      }

      if (userCrop.sowingDate) {
        const sowingDate = new Date(userCrop.sowingDate);
        const today = new Date();
        const diffMs = today.getTime() - sowingDate.getTime();
        dat = Math.floor(diffMs / (1000 * 60 * 60 * 24));

        currentStage = await prisma.cropStageMaster.findFirst({
          where: {
            cropId: userCrop.cropId,
            ...(varietyRecord
              ? {
                  OR: [{ varietyId: varietyRecord.id }, { varietyId: null }],
                }
              : { varietyId: null }),
            datStart: { lte: dat },
            datEnd: { gte: dat },
          },
          include: {
            variety: true,
            popIcon: true,
          },
          orderBy: {
            varietyId: "desc",
          },
        });
      }

      return {
        ...userCrop,
        dat,
        varietyRecord,
        currentStage,
      };
    }),
  );

  const qUserCropIdRaw = req.query?.userCropId;
  const parsedUserCropId =
    qUserCropIdRaw !== undefined &&
    qUserCropIdRaw !== null &&
    String(qUserCropIdRaw).trim() !== ""
      ? Number(qUserCropIdRaw)
      : NaN;

  let focusedUserCrop =
    Number.isFinite(parsedUserCropId) && userCropsWithStage.length > 0
      ? (userCropsWithStage.find((x) => x.id === parsedUserCropId) ?? null)
      : null;
  if (!focusedUserCrop && userCropsWithStage.length > 0) {
    focusedUserCrop =
      userCropsWithStage.find((x) => x.isCurrent) ?? userCropsWithStage[0];
  }

  const resolveStageVarietyIdForCropRow = async (
    uc: (typeof userCropsWithStage)[0],
    applyQueryVariety: boolean,
  ): Promise<number | null> => {
    const qRaw = req.query?.varietyId;
    const qNum =
      qRaw !== undefined && qRaw !== null && String(qRaw).trim() !== ""
        ? Number(qRaw)
        : NaN;
    if (applyQueryVariety && Number.isFinite(qNum)) {
      const belongs = await prisma.cropVariety.findFirst({
        where: { id: qNum, cropId: uc.cropId },
        select: { id: true },
      });
      if (belongs) return qNum;
    }
    if (uc.varietyRecord?.id) return uc.varietyRecord.id;
    const firstV = await prisma.cropVariety.findFirst({
      where: { cropId: uc.cropId },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    return firstV?.id ?? null;
  };

  const buildVarietyWhere = (stageVarietyId: number | null) =>
    stageVarietyId !== null
      ? { OR: [{ varietyId: stageVarietyId }, { varietyId: null }] }
      : { varietyId: null };

  /**
   * Root `stageMasterData`:
   * - `?varietyId=` → us variety ki DB row se `cropId` (alag crop ho sakta hai focused user-crop se).
   * - Bina param → focused user-crop ka `cropId` + us row ki variety (saved / pehli variety).
   */
  const qRawVid = req.query?.varietyId;
  const qVidNum =
    qRawVid !== undefined && qRawVid !== null && String(qRawVid).trim() !== ""
      ? Number(qRawVid)
      : NaN;

  let stageMasterCropId: number | null = null;
  let stageVarietyId: number | null = null;
  let isExplicitVarietyForStageMaster = false;

  if (Number.isFinite(qVidNum)) {
    const varietyRow = await prisma.cropVariety.findFirst({
      where: { id: qVidNum },
      select: { id: true, cropId: true },
    });
    if (varietyRow) {
      stageMasterCropId = varietyRow.cropId;
      stageVarietyId = varietyRow.id;
      isExplicitVarietyForStageMaster = true;
      /** `focusedUserCropId` / query-variety wale stages isi user-crop row se align hon */
      const exactVarietyRow = userCropsWithStage.find(
        (uc) =>
          uc.cropId === varietyRow.cropId &&
          (uc.varietyId === qVidNum || uc.varietyRecord?.id === qVidNum),
      );
      const sameCropRow = userCropsWithStage.find(
        (uc) => uc.cropId === varietyRow.cropId,
      );
      focusedUserCrop = exactVarietyRow ?? sameCropRow ?? focusedUserCrop;
    }
  }

  if (stageMasterCropId === null && focusedUserCrop) {
    stageMasterCropId = focusedUserCrop.cropId;
    stageVarietyId = await resolveStageVarietyIdForCropRow(
      focusedUserCrop,
      false,
    );
  }

  const stageVarietyWhere =
    isExplicitVarietyForStageMaster && stageVarietyId !== null
      ? { varietyId: stageVarietyId }
      : buildVarietyWhere(stageVarietyId);

  const allStages =
    stageMasterCropId !== null
      ? await prisma.cropStageMaster.findMany({
          where: {
            cropId: stageMasterCropId,
            ...stageVarietyWhere,
          },
          include: {
            crop: {
              select: {
                id: true,
                name: true,
                icon: { select: { file: true } },
                image: { select: { file: true } },
              },
            },
            variety: true,
            popIcon: true,
          },
          orderBy: [{ datStart: "asc" }, { id: "asc" }],
        })
      : [];

  const stageMasterData = allStages.map((stage) => ({
    id: stage.id,
    cropId: stage.cropId,
    cropName: stage.crop?.name ?? null,
    cropIcon: stage.crop?.icon?.file ?? DEFAULT_CROP_ICON,
    cropImage: stage.crop?.image?.file ?? null,
    varietyId: stage.varietyId ?? null,
    varietyName: stage.variety?.name ?? null,
    stageName: stage.stageName,
    datStart: stage.datStart,
    datEnd: stage.datEnd,
    durationDays:
      typeof stage.datStart === "number" && typeof stage.datEnd === "number"
        ? stage.datEnd - stage.datStart + 1
        : null,
    pop: {
      description: stage.pop ?? "",
      pop_icon_img: stage.popIcon?.file ?? "",
    },
    createdAt: stage.createdAt,
    updatedAt: stage.updatedAt,
  }));

  const selectedCrops = await Promise.all(
    userCropsWithStage.map(async (uc) => {
      const rowStageVid = await resolveStageVarietyIdForCropRow(
        uc,
        focusedUserCrop !== null && uc.id === focusedUserCrop.id,
      );
      const rowWhere = buildVarietyWhere(rowStageVid);
      const stages = await prisma.cropStageMaster.findMany({
        where: { cropId: uc.cropId, ...rowWhere },
        include: {
          crop: { select: { id: true, name: true } },
          variety: true,
          popIcon: true,
        },
        orderBy: [{ datStart: "asc" }, { id: "asc" }],
      });

      let rowCurrent = uc.currentStage;
      if (uc.sowingDate) {
        rowCurrent = await prisma.cropStageMaster.findFirst({
          where: {
            cropId: uc.cropId,
            ...rowWhere,
            datStart: { lte: uc.dat },
            datEnd: { gte: uc.dat },
          },
          include: { variety: true, popIcon: true },
          orderBy: { varietyId: "desc" },
        });
      }

      let rowNext = null;
      if (rowCurrent) {
        rowNext = await prisma.cropStageMaster.findFirst({
          where: {
            cropId: uc.cropId,
            datStart: { gt: rowCurrent.datEnd },
            ...rowWhere,
          },
          orderBy: { datStart: "asc" },
        });
      }

      const selectedVarietyIds = (uc.selectedVarieties ?? [])
        .map((sv: any) => sv?.variety?.id)
        .filter((id: any) => Number.isFinite(Number(id)))
        .map((id: any) => Number(id));
      const selectedVarieties = (uc.selectedVarieties ?? [])
        .map((sv: any) => sv?.variety)
        .filter(Boolean)
        .map((v: any) => ({ id: Number(v.id), name: String(v.name ?? "") }));

      const fallbackVarietyId =
        uc.varietyRecord?.id ??
        (Number.isFinite(Number(uc.varietyId)) ? Number(uc.varietyId) : null) ??
        (/^\d+$/.test(String(uc.variety ?? "")) ? Number(uc.variety) : null);
      const fallbackVarietyName =
        uc.varietyRecord?.name ??
        (typeof uc.variety === "string" && /^\d+$/.test(uc.variety)
          ? null
          : (uc.variety ?? null));

      const finalVarietyIds =
        selectedVarietyIds.length > 0
          ? selectedVarietyIds
          : fallbackVarietyId != null
            ? [fallbackVarietyId]
            : [];
      const finalVarieties =
        selectedVarieties.length > 0
          ? selectedVarieties
          : fallbackVarietyId != null
            ? [{ id: fallbackVarietyId, name: fallbackVarietyName ?? "" }]
            : [];

      return {
        id: uc.id,
        cropId: uc.cropId,
        name: uc.crop?.name ?? "—",
        icon: uc.crop?.icon?.file ?? DEFAULT_CROP_ICON,
        image: uc.crop?.image?.file ?? null,
        varietyIds: finalVarietyIds,
        varieties: finalVarieties,
        isCurrent: uc.isCurrent,
        sowingDate: uc.sowingDate ?? null,
        daysAfterSowing: uc.dat,
        land: uc.land ?? null,
        actions: rowCurrent,
        nextTask: rowNext
          ? { title: `Agla Kaam: ${rowNext.stageName}` }
          : "Agla Kam: Posan Spray",
        activities: stages.map((stage) => {
          const isCurrent = uc.dat >= stage.datStart && uc.dat <= stage.datEnd;
          const isCompleted = uc.dat > stage.datEnd;
          return {
            id: stage.id,
            title: stage.stageName,
            days: `${stage.datEnd} days`,
            description: stage.pop ?? null,
            nextTask: "Agla Kam: Posan Spray",
            flag: isCurrent
              ? "Current Stage"
              : isCompleted
                ? "Completed"
                : "Upcoming",
          };
        }),
      };
    }),
  );

  const kisanSaathi = user.createdBy
    ? await prisma.user.findFirst({
        where: { id: user.createdBy },
        select: { id: true, name: true, mobile: true },
      })
    : null;

  const data = {
    ui: {
      screenTitle: "Meri Fasal",
      progressSectionTitle: "Fasal ki pragati",
      activitySectionTitle: "Meri kheti ki diary",
      nextTaskLabelPrefix: "Agla Kaam:",
      landAreaLabel: "Boai kshetra",
      sowingAreaUnit: "acre",
      daysLabel: "Din",
      stepsFooterLine: "kadam poore",
      loadingText: "Load ho raha hai…",
      emptyTitle: "Koi fasal data nahi",
      emptySubtitle: "Yahan aapki fasal ki jankari dikhegi.",
      nowBadgeText: "Abhi",
      progressCompleteLabel: "Poorn",
      retryLabel: "Dobara koshish karein",
      krishiSaathiLabel: "Krishi Saathi",
      addCropHeroTitle: "Nayi fasal jodiye",
      addCropHeroSubtitle: "Apni fasal ki jankari add karke sujhav paaiye.",
    },
    stageMasterData,
    /**
     * Bina `varietyId`: `userCropId` → `isCurrent` → pehli row.
     * Saath mein `varietyId`: us variety ke `cropId` wali user-crop row (pehle same `varietyId` match, warna same crop ki pehli row).
     */
    focusedUserCropId: focusedUserCrop?.id ?? null,
    focusedUservarietyId:
      Number.isFinite(qVidNum) && qVidNum > 0
        ? qVidNum
        : ((focusedUserCrop as any)?.varietyRecord?.id ??
          focusedUserCrop?.varietyId ??
          null),
    selectedCrops,

    actions: [
      { key: "farm_training", label: "Farm Training" },
      { key: "question_answer", label: "Sawal Jawab" },
      { key: "dr_kranti", label: DR_KRANTI_NAME },
    ],
    krishiSaathi: {
      name: DR_KRANTI_NAME,
      contact: APP_SUPPORT_PHONE,
      whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
    },
  };

  return apiResponse(res, 200, data, "My crop screen data");
};

export const getDawaListForStage = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId as number | undefined;
    const wishlistSet = await getWishlistedProductIdSet(userId);

    const user = await prisma.user.findUnique({
      where: { id: userId ?? -1 },
      select: { isUserFormer: true, name: true },
    });
    const isUserFarmer = user?.isUserFormer === true;

    const appStateId =
      userId != null ? await resolveAppUserStateId(userId) : null;

    const carts = await prisma.cart.findMany({
      where: {
        OR: [{ userId: userId ?? -1 }, { createdBy: userId ?? -1 } as any],
      },
      include: {
        items: {
          include: {
            product: {
              include: {
                thumbnail: { select: { file: true } },
                gallery: {
                  orderBy: { sortOrder: "asc" },
                  select: {
                    sortOrder: true,
                    image: { select: { file: true } },
                  },
                },
              },
            },
            variant: {
              include: {
                variantValues: {
                  include: { attributeValue: true },
                },
              },
            },
          },
        },
      },
    });
    const cartItemByProductId = new Map<number, any>();
    for (const cart of carts ?? []) {
      for (const ci of cart?.items ?? []) {
        if (!cartItemByProductId.has(Number(ci.productId))) {
          cartItemByProductId.set(Number(ci.productId), ci);
        }
      }
    }

    const productListLimit = 15;
    // Fetch a larger pool then shuffle so up to `productListLimit` cards vary per request.
    const rawProducts = await prisma.product.findMany({
      where:
        appStateId != null
          ? {
              status: "ACTIVE",
              ...productWhereHasVariantInState(appStateId),
            }
          : { status: "ACTIVE", id: { in: [] } },
      orderBy: { id: "desc" },
      take: Math.max(productListLimit * 4, 40),
      include: {
        thumbnail: true,
        gallery: {
          orderBy: { sortOrder: "asc" },
          select: {
            sortOrder: true,
            image: { select: { file: true } },
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            bannerImage: { select: { file: true } },
          },
        },
        shipping: {
          select: { estimatedDays: true },
        },
        cropStages: {
          take: 1,
          include: {
            stageMaster: {
              select: { stageName: true },
            },
          },
        },
        variants: {
          where: { status: "ACTIVE" },
          include: {
            variantValues: {
              select: {
                attributeValue: { select: { name: true } },
              },
            },
            locationPrices: {
              where:
                appStateId != null
                  ? listingLocationPriceWhere(appStateId)
                  : undefined,
              take: 1,
            },
          },
        },
      },
    });

    const products = rawProducts
      .slice()
      .sort(() => Math.random() - 0.5)
      .slice(0, productListLimit);

    /** Gallery/thumbnail URLs only — exclude common video file extensions. */
    const isVideoMediaUrl = (file: string): boolean =>
      /\.(mp4|webm|mov|m4v|avi|mkv)(?:$|[?#&/])/i.test(String(file).trim());

    const productListImages = (p: {
      gallery?: { sortOrder: number; image: { file: string | null } | null }[];
      thumbnail?: { file: string | null } | null;
    }): string[] => {
      const fromGallery = (p.gallery ?? [])
        .map((g) => g.image?.file)
        .filter((f): f is string => typeof f === "string" && f.trim() !== "")
        .filter((f) => !isVideoMediaUrl(f));
      if (fromGallery.length > 0) {
        return fromGallery;
      }
      const t = p.thumbnail?.file;
      const ts = t != null ? String(t).trim() : "";
      if (ts !== "" && !isVideoMediaUrl(ts)) {
        return [ts];
      }
      return [];
    };

    const items = products.map((p) => {
      const images = productListImages(p);
      const primaryImage = images[0] ?? null;

      const benefitsArr = String(p.benefits ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const subtitle =
        p.formulation?.toString?.().trim?.() ||
        p.shortDescription?.toString?.().trim?.() ||
        "";

      const badges = benefitsArr.length > 0 ? benefitsArr.slice(0, 2) : [];

      const stageName = p.cropStages?.[0]?.stageMaster?.stageName ?? null;
      const stageTag =
        stageName && !String(stageName).toLowerCase().includes("avastha")
          ? `${stageName} avastha`
          : (stageName ?? "Tillering avastha");

      const estimatedDays = p.shipping?.estimatedDays ?? null;
      const note =
        estimatedDays != null
          ? `Delivery in ${estimatedDays} days`
          : "Delivery in 24 hours";

      const variants = (p.variants ?? []).map((v: any) => {
        const loc = v?.locationPrices?.[0];
        const priceNumber = isUserFarmer
          ? (loc?.farmerPrice ?? loc?.sellerPrice ?? null)
          : (loc?.sellerPrice ?? loc?.farmerPrice ?? null);
        const unitLabel =
          v?.variantValues
            ?.map((vv: any) => vv?.attributeValue?.name)
            .filter(Boolean)
            .join(" ") ||
          v?.sku ||
          "1 unit";
        return {
          variantId: v?.id ?? null,
          variantName: unitLabel,
          price: priceNumber != null ? Number(priceNumber) : null,
        };
      });

      const firstVariant: any = variants?.[0];
      const unitLabel = firstVariant?.variantName ?? "1 unit";
      const priceNumber = firstVariant?.price ?? null;

      const price =
        priceNumber != null
          ? `₹ ${priceNumber.toString()} / ${unitLabel}`
          : null;

      const cartItem = cartItemByProductId.get(Number(p.id)) ?? null;
      const cartPackSize =
        cartItem?.variant?.variantValues
          ?.map((vv: any) => vv?.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        cartItem?.variant?.sku ||
        null;
      const cartUnitPrice = Number(
        cartItem?.sellerPrice ?? cartItem?.farmerPrice ?? 0,
      );
      const cartProduct = cartItem?.product;
      const cartImages = cartProduct ? productListImages(cartProduct) : images;
      const cartPrimaryImage = cartImages[0] ?? primaryImage;

      const inCart = cartItem
        ? {
            id: cartItem.id,
            productId: cartItem.productId,
            variantId: cartItem.variantId,
            productName: cartItem.product?.name ?? p.name,
            image: cartPrimaryImage,
            images: cartImages,
            variant_name: cartPackSize,
            quantity: Number(cartItem.quantity ?? 0),
            price: cartUnitPrice,
            total: cartUnitPrice * Number(cartItem.quantity ?? 0),
            farmerId: Number(userId ?? 0),
            farmerName: user?.name ?? null,
            isWishlist: wishlistSet.has(p.id),
          }
        : null;

      return {
        id: p.id,
        name: p.name,
        image: primaryImage,
        images,
        subtitle,
        badges,
        stageTag,
        price,
        note,
        variant_id: firstVariant?.variantId ?? null,
        variant_name: firstVariant?.variantName ?? null,
        variants,
        isWishlist: wishlistSet.has(p.id),
        isCartAdded: !!cartItem,
        inCart,
        category: p.category
          ? {
              id: p.category.id,
              name: p.category.name,
              image: p.category.bannerImage?.file ?? null,
            }
          : null,
      };
    });

    const categories = await prisma.category.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        bannerImage: { select: { file: true } },
      },
      orderBy: { id: "asc" },
    });

    const categoryList = categories.map((c) => ({
      id: c.id,
      name: c.name,
      image: c.bannerImage?.file ?? null,
    }));

    const data = {
      question: "Kaun si dawa paidavar badhaye?",
      subtitle:
        "Aapki fasal ki sehat aur sthiti ke anusar kaun si dawa paidavar badhaye?",
      stage: "Tillering",
      products: items,
      kisanSaathi: {
        name: DR_KRANTI_NAME,
        contact: APP_SUPPORT_PHONE,
        whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
      },
      category: categoryList,
    };

    return apiResponse(res, 200, data, "Dawa list for current crop stage");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

// New API: show crop + variety options (for add farmer crops UI)
// and also show user's currently selected crops (isCurrent=true).
export const getMyCropsData = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Unauthorized");
      return;
    }

    const result = await getMyCropsDataService(Number(userId));
    apiResponse(res, 200, result, "My crops data");
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

// Update user's selected crops (UserCrop table)
export const updateCrops = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Unauthorized");
      return;
    }

    const cropsRaw = req.body?.crops ?? [];
    const cropsNormalized = (Array.isArray(cropsRaw) ? cropsRaw : []).map(
      (c: any) => {
        if (typeof c === "number") {
          return { cropId: c, isCurrent: true };
        }
        // If client sends { cropId, varietyIds:[...] }, keep array and also set first id as backward-compatible `variety`.
        if (c?.cropId != null && Array.isArray(c?.varietyIds)) {
          const normalizedVarietyIds = c.varietyIds
            .map((v: any) => Number(v))
            .filter((v: number) => Number.isFinite(v) && v > 0);
          return {
            ...c,
            varietyIds: normalizedVarietyIds,
            variety:
              c?.variety != null
                ? c.variety
                : normalizedVarietyIds.length > 0
                  ? String(normalizedVarietyIds[0])
                  : c?.variety,
          };
        }
        // If client sends { cropId, varietyId }, convert it to `variety` (UserCrop.variety column).
        if (
          c?.cropId != null &&
          c?.varietyId != null &&
          (c?.variety == null || c?.variety === "")
        ) {
          return {
            ...c,
            variety: String(c.varietyId),
          };
        }

        // If client sends { cropId, variety } already, keep it.
        return c;
      },
    );

    const result = await authService.updateFarmers(Number(userId), {
      crops: cropsNormalized,
    });

    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getCropStages = async (req: any, res: Response) => {
  const userId = req?.user?.userId;
  const { cropId, stage_id, stageId, varietyId } = req.body;
  const wishlistSet = await getWishlistedProductIdSet(userId);
  const carts = await prisma.cart.findMany({
    where: {
      OR: [{ userId: userId ?? -1 }, { createdBy: userId ?? -1 } as any],
    },
    include: {
      items: {
        include: {
          product: { include: { thumbnail: { select: { file: true } } } },
          variant: {
            include: {
              variantValues: { include: { attributeValue: true } },
            },
          },
        },
      },
    },
  });
  const cartItemByProductId = new Map<number, any>();
  for (const cart of carts ?? []) {
    for (const ci of cart.items ?? []) {
      if (!cartItemByProductId.has(Number(ci.productId))) {
        cartItemByProductId.set(Number(ci.productId), ci);
      }
    }
  }

  if (!cropId) {
    return apiResponse(res, 400, null, "cropId is required");
  }

  const userCrop = await prisma.userCrop.findFirst({
    where: {
      userId,
      cropId: Number(cropId),
      isCurrent: true,
    },
    include: { crop: true },
  });

  if (!userCrop) {
    return apiResponse(
      res,
      404,
      null,
      "No active crop found for this user with given cropId",
    );
  }

  const requestedVarietyId =
    varietyId != null && varietyId !== "" ? Number(varietyId) : null;

  let varietyRecord = null;
  if (
    requestedVarietyId != null &&
    Number.isFinite(requestedVarietyId) &&
    requestedVarietyId > 0
  ) {
    varietyRecord = await prisma.cropVariety.findFirst({
      where: { id: requestedVarietyId, cropId: userCrop.cropId },
    });
  }

  if (!varietyRecord && userCrop.variety) {
    const varietyAsNumber = Number(userCrop.variety);
    varietyRecord = await prisma.cropVariety.findFirst({
      where: {
        cropId: userCrop.cropId,
        OR: [
          ...(isNaN(varietyAsNumber) ? [] : [{ id: varietyAsNumber }]),
          { name: userCrop.variety },
        ],
      },
    });
  }

  const hasExplicitVariety =
    requestedVarietyId != null &&
    Number.isFinite(requestedVarietyId) &&
    requestedVarietyId > 0;

  const varietyFilter = varietyRecord
    ? hasExplicitVariety
      ? { varietyId: varietyRecord.id }
      : { OR: [{ varietyId: varietyRecord.id }, { varietyId: null }] }
    : { varietyId: null };

  const requestedStageId =
    stage_id != null
      ? Number(stage_id)
      : stageId != null
        ? Number(stageId)
        : undefined;

  // Calculate DAT for done/current flags
  let dat = 0;
  if (userCrop.sowingDate) {
    const diffMs =
      new Date().getTime() - new Date(userCrop.sowingDate).getTime();
    dat = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  const allStages = await prisma.cropStageMaster.findMany({
    where: {
      cropId: Number(cropId),
      ...varietyFilter,
    },
    include: {
      variety: true,
      popIcon: true,
    },
    orderBy: { datStart: "asc" },
  });

  if (!allStages.length) {
    return apiResponse(res, 404, null, "No stages found for this crop");
  }

  // Deduplicate stages by `stageId` (can happen when both variety-specific and variety-null rows exist)
  const normalizedStages =
    varietyRecord != null
      ? (() => {
          const sorted = [...allStages].sort((a: any, b: any) => {
            const aPref = a.varietyId === varietyRecord.id ? 1 : 0;
            const bPref = b.varietyId === varietyRecord.id ? 1 : 0;
            if (aPref !== bPref) return bPref - aPref;
            return a.datStart - b.datStart;
          });
          const byStageId = new Map<number, any>();
          for (const s of sorted) {
            if (!byStageId.has(s.stageId)) byStageId.set(s.stageId, s);
          }
          return Array.from(byStageId.values()).sort(
            (a: any, b: any) => a.datStart - b.datStart,
          );
        })()
      : allStages;

  let stageDetailBase: any =
    requestedStageId != null && !Number.isNaN(requestedStageId)
      ? (normalizedStages.find((s: any) => s.stageId === requestedStageId) ??
        normalizedStages.find((s: any) => s.id === requestedStageId) ??
        allStages.find((s: any) => s.stageId === requestedStageId) ??
        allStages.find((s: any) => s.id === requestedStageId) ??
        null)
      : (normalizedStages.find(
          (s: any) => dat >= s.datStart && dat <= s.datEnd,
        ) ?? null);

  // If explicit stage_id/stageId is sent but variety-filtered stage list misses it,
  // fallback to direct lookup within the same crop.
  if (
    !stageDetailBase &&
    requestedStageId != null &&
    !Number.isNaN(requestedStageId)
  ) {
    stageDetailBase = await prisma.cropStageMaster.findFirst({
      where: {
        cropId: Number(cropId),
        OR: [{ stageId: requestedStageId }, { id: requestedStageId }],
      },
      orderBy: { id: "asc" },
    });
  }

  if (!stageDetailBase) {
    return apiResponse(res, 404, null, "Stage detail not found");
  }

  const logicalStageId = Number((stageDetailBase as any).stageId);

  const stageIdToMaster = await prisma.cropStageMaster.findMany({
    where: {
      cropId: Number(cropId),
      stageId: { in: normalizedStages.map((s: any) => Number(s.stageId)) },
    },
    select: { id: true, stageId: true },
  });
  const masterIdToStageId = new Map<number, number>();
  for (const row of stageIdToMaster) {
    masterIdToStageId.set(Number(row.id), Number(row.stageId));
  }

  const stageProductRows = await prisma.cropStageProduct.findMany({
    where: {
      stageMasterId: { in: stageIdToMaster.map((x: any) => x.id) },
      product: { status: "ACTIVE" },
    },
    include: {
      product: {
        include: {
          thumbnail: true,
          category: {
            select: {
              id: true,
              name: true,
              bannerImage: { select: { file: true } },
            },
          },
          shipping: { select: { estimatedDays: true } },
          variants: {
            where: { status: "ACTIVE" },
            take: 1,
            orderBy: { id: "asc" },
            include: {
              locationPrices: {
                take: 1,
                orderBy: { id: "asc" },
                select: { sellerPrice: true, farmerPrice: true },
              },
            },
          },
        },
      },
    },
  });

  const productsByLogicalStage = new Map<number, any[]>();
  const seenByStage = new Map<number, Set<number>>();
  for (const row of stageProductRows) {
    const sid = masterIdToStageId.get(Number(row.stageMasterId));
    if (!sid) continue;
    if (!seenByStage.has(sid)) seenByStage.set(sid, new Set<number>());
    if (!productsByLogicalStage.has(sid)) productsByLogicalStage.set(sid, []);
    const seen = seenByStage.get(sid)!;
    if (seen.has(Number(row.productId))) continue;
    seen.add(Number(row.productId));
    productsByLogicalStage.get(sid)!.push(row);
  }

  const shortNameMap: Record<string, string> = {
    nursery: "Nursery",
    transplant: "Ropai",
    vegetative: "Badhwaar",
    tillering: "Phutaav",
    "panicle initiation": "Bali Vikas",
    booting: "Booting",
    flowering: "Phool",
    "grain filling": "Daana",
  };
  const iconMap: Record<string, string> = {
    nursery: "seed-outline",
    transplant: "swap-horizontal",
    vegetative: "leaf",
    tillering: "grain",
    "panicle initiation": "flower-outline",
    booting: "sprout",
    flowering: "flower",
    "grain filling": "wheat",
  };
  const colorMap: Record<string, string> = {
    nursery: "#10B981",
    transplant: "#3B82F6",
    vegetative: "#059669",
    tillering: "#F59E0B",
    "panicle initiation": "#8B5CF6",
    booting: "#EC4899",
    flowering: "#EF4444",
    "grain filling": "#D97706",
  };

  const stages = normalizedStages.map((stage: any) => {
    const key = String(stage.stageName ?? "")
      .trim()
      .toLowerCase();
    const done = dat > stage.datEnd;
    const current = dat >= stage.datStart && dat <= stage.datEnd;
    const startDay = Number(stage.datStart ?? 0);
    const endDay = Number(stage.datEnd ?? 0);
    return {
      id: Number(stage.stageId),
      name: stage.stageName,
      shortName: shortNameMap[key] ?? stage.stageName,
      icon: iconMap[key] ?? "leaf",
      color: colorMap[key] ?? "#10B981",
      pillDoneColor: "rgba(31,184,72,0.12)",
      pillDoneBorder: "rgba(31,184,72,0.4)",
      days: Math.max(0, endDay - startDay),
      startDay,
      endDay,
      done,
      current,
    };
  });

  const stageDetails: Record<string, any> = {};
  for (const st of normalizedStages as any[]) {
    const sid = Number(st.stageId);
    const popText = String(st.pop ?? "").trim();
    const popSentences = popText
      .split(/[\n.]+/)
      .map((s: string) => s.trim())
      .filter(Boolean);

    const recommendation = popSentences.length
      ? popSentences.slice(0, 2).join(". ") + "."
      : "Is stage me sahi sinchai aur poshan banaye rakhein.";
    const activities = popSentences.length
      ? popSentences.slice(0, 4)
      : ["Sahi sinchai rakhein", "Khet ki dekhrekh karein"];

    const stageRows = productsByLogicalStage.get(sid) ?? [];
    const products = stageRows.map((sp: any) => {
      const product = sp.product;
      const variants = (product?.variants ?? []).map((v: any) => {
        const lp = v?.locationPrices?.[0];
        const priceNumber = lp?.sellerPrice ?? lp?.farmerPrice ?? null;
        const unitLabel =
          v?.variantValues
            ?.map((vv: any) => vv?.attributeValue?.name)
            .filter(Boolean)
            .join(" ") ||
          v?.sku ||
          "1 unit";
        return {
          variantId: v?.id ?? null,
          variantName: unitLabel,
          price: priceNumber != null ? Number(priceNumber) : null,
        };
      });
      const firstVariant = variants?.[0];
      const price = firstVariant?.price ?? product?.price ?? 0;
      const unit = firstVariant?.variantName ?? product?.dosage ?? "1 unit";
      const benefitsArr = String(product?.benefits ?? "")
        .split(/[\n,]/)
        .map((x: string) => x.trim())
        .filter(Boolean);
      const subtitle =
        product?.formulation?.toString?.().trim?.() ||
        product?.shortDescription?.toString?.().trim?.() ||
        "";
      const stageName = st.stageName ?? null;
      const stageTag =
        stageName && !String(stageName).toLowerCase().includes("avastha")
          ? `${stageName} avastha`
          : (stageName ?? "Tillering avastha");
      const estimatedDays = product?.shipping?.estimatedDays ?? null;
      const note =
        estimatedDays != null
          ? `Delivery in ${estimatedDays} days`
          : "Delivery in 24 hours";
      const cartItem =
        cartItemByProductId.get(Number(product?.id ?? 0)) ?? null;
      const cartPackSize =
        cartItem?.variant?.variantValues
          ?.map((vv: any) => vv?.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        cartItem?.variant?.sku ||
        null;
      const cartUnitPrice = Number(
        cartItem?.sellerPrice ?? cartItem?.farmerPrice ?? 0,
      );
      const inCart = cartItem
        ? {
            id: cartItem.id,
            productId: cartItem.productId,
            variantId: cartItem.variantId,
            productName: cartItem.product?.name ?? product?.name ?? null,
            image:
              cartItem.product?.thumbnail?.file ??
              product?.thumbnail?.file ??
              null,
            variant_name: cartPackSize,
            quantity: Number(cartItem.quantity ?? 0),
            price: cartUnitPrice,
            total: cartUnitPrice * Number(cartItem.quantity ?? 0),
            farmerId: Number(userId ?? 0),
            farmerName: null,
            isWishlist: wishlistSet.has(Number(product?.id ?? 0)),
          }
        : null;
      return {
        id: product?.id ?? null,
        name: product?.name ?? null,
        image: product?.thumbnail?.file ?? null,
        subtitle,
        badges: benefitsArr.slice(0, 2),
        stageTag,
        price: `₹ ${Number(price) || 0} / ${unit}`,
        note,
        variant_id: firstVariant?.variantId ?? null,
        variant_name: firstVariant?.variantName ?? null,
        variants,
        isWishlist: wishlistSet.has(Number(product?.id ?? 0)),
        isCartAdded: !!cartItem,
        inCart,
        category: product?.category
          ? {
              id: product.category.id,
              name: product.category.name,
              image: getImageUrl(product.category.bannerImage?.file, true),
            }
          : null,
        productId: String(product?.id ?? ""),
        formulation: product?.formulation ?? null,
        dose: unit,
        benefit: benefitsArr[0] ?? null,
        rawPrice: Number(price) || 0,
      };
    });

    const benefitsSet = new Set<string>();
    stageRows.forEach((sp: any) => {
      const b = sp.product?.benefits;
      if (!b) return;
      String(b)
        .split(/[\n,]/)
        .map((x: string) => x.trim())
        .filter(Boolean)
        .forEach((x: string) => benefitsSet.add(x));
    });

    stageDetails[String(sid)] = {
      title: st.stageName,
      duration: `Day ${Number(st.datStart ?? 0)} – Day ${Number(st.datEnd ?? 0)}`,
      description: popText || "",
      recommendation,
      activities,
      benefits: Array.from(benefitsSet),
      products,
    };
  }

  const totalDays =
    normalizedStages.length > 0
      ? Number(
          Math.max(...normalizedStages.map((s: any) => Number(s.datEnd ?? 0))),
        )
      : 0;

  const data = {
    cropName: userCrop?.crop?.name ?? "—",
    cropImage:
      (userCrop as any)?.crop?.image?.file ??
      (userCrop as any)?.crop?.icon?.file ??
      null,
    totalDays,
    programLabel: `${totalDays} Din ka Program`,
    currentStageId: logicalStageId,
    dynamicUI: {
      headerColor: "#0D7A4C",
      headerGradient: ["#11996A", "#0D7A4C", "#0A6340"],
      accentColor: "#1fb848",
      progressTrackColor: "rgba(255,255,255,0.15)",
      progressFillColor: "#FFFFFF",
      cardBackground: "#FFFFFF",
      cardBorderColor: "#CED9D3",
      tipBackground: "#FFF8EE",
      tipBorderColor: "#FDDCB5",
      tipIconColor: "#E8920D",
      benefitIconColor: "#1fb848",
      buyButtonColor: "#0D7A4C",
      cartButtonBorderColor: "#0D7A4C",
      ctaBackground: "#0D7A4C",
      labels: {
        progressStart: "Shuru",
        progressEnd: "Khatam",
        dayPrefix: "Din",
        currentBadge: "ABHI KA STAGE",
        doneBadge: "COMPLETE",
        futureBadge: "AANE WALA",
        activitiesTitle: "Kya Karein",
        benefitsTitle: "Fayde",
        productsTitle: "Zaroori Dawai Kit",
        productCountSuffix: "items",
        ctaLabel: "Poori Kit dekhein",
        buyButton: "Khareedein",
        cartButton: "Cart",
        noDetailText:
          "Is stage ki detail abhi uplabdh nahi hai. Current stage select karein.",
        loadingText: "Fasal detail load ho rahi hai...",
        errorTitle: "Fasal detail load nahi hui",
        retryButton: "Retry",
        stageMetaSuffix: "din",
        stageOfLabel: "of",
      },
      icons: {
        progress: "calendar-outline",
        tip: "bulb",
        benefit: "checkmark-circle",
        product: "package-variant-closed",
        cta: "cart",
        buy: "arrow-forward",
        cart: "cart-outline",
        back: "chevron-back",
        forward: "chevron-forward",
      },
    },
    stages,
    stageDetails,
  };

  return apiResponse(res, 200, data, "Crop stage details fetched successfully");
};

export const getStageDetail = async (req: any, res: Response) => {
  const { stageId } = req.body;
  const userId = req?.user?.userId;

  if (!stageId) {
    return apiResponse(res, 400, null, "stageId is required");
  }

  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    include: { location: true },
  });

  const userCrop = await prisma.userCrop.findFirst({
    where: { userId, isCurrent: true },
    include: { crop: true },
  });

  let varietyRecord = null;
  if (userCrop?.variety) {
    const varietyAsNumber = Number(userCrop.variety);
    varietyRecord = await prisma.cropVariety.findFirst({
      where: {
        cropId: userCrop.cropId,
        OR: [
          ...(isNaN(varietyAsNumber) ? [] : [{ id: varietyAsNumber }]),
          { name: userCrop.variety },
        ],
      },
    });
  }

  let dat = 0;
  if (userCrop?.sowingDate) {
    const diffMs =
      new Date().getTime() - new Date(userCrop.sowingDate).getTime();
    dat = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  const varietyFilter = varietyRecord
    ? { OR: [{ varietyId: varietyRecord.id }, { varietyId: null }] }
    : { varietyId: null };

  const [allStages, currentStage] = await Promise.all([
    prisma.cropStageMaster.findMany({
      where: {
        cropId: userCrop?.cropId ?? 0,
        ...varietyFilter,
      },
      orderBy: { datStart: "asc" },
    }),
    prisma.cropStageMaster.findFirst({
      where: { id: Number(stageId) },
      include: {
        variety: true,
        products: {
          include: {
            product: {
              include: {
                thumbnail: true,
                variants: {
                  include: {
                    variantValues: {
                      include: {
                        attributeValue: {
                          include: {
                            attribute: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }) as any,
  ]);

  if (!currentStage) {
    return apiResponse(res, 404, null, "Stage not found");
  }

  const userState = user?.location?.state
    ? await prisma.state.findFirst({
        where: {
          name: {
            contains: user.location.state,
            mode: "insensitive",
          },
        },
      })
    : null;

  const minDat = allStages[0]?.datStart ?? 0;
  const maxDat = allStages[allStages.length - 1]?.datEnd ?? 0;

  const data = {
    cropName: userCrop?.crop?.name ?? "—",
    programDays: `110 - 120 Day Crop Program`,

    currentStage: {
      id: currentStage.id,
      stageId: currentStage.stageId,
      title: currentStage.pop,
      name: currentStage.stageName,
      duration: `${currentStage.datStart} - ${currentStage.datEnd} DAT`,
      description: "Long copy for the white card body.",
      recommendation: "Is stage par 19:19:19 aur Zinox ka spray karein",
    },

    stages: allStages.map((stage: any) => {
      const isCurrent = dat >= stage.datStart && dat <= stage.datEnd;
      const isCompleted = dat > stage.datEnd;

      return {
        id: stage.id,
        stageId: stage.stageId,
        name: stage.stageName,
        days: `${stage.datStart} - ${stage.datEnd} days`,
        flag: isCurrent ? "Current" : isCompleted ? "Completed" : "Upcoming",
        ...(isCurrent && { description: stage.pop ?? null }),
        description: "Long copy for the white card body.",
      };
    }),

    products:
      currentStage.products?.map((p: any) => {
        const product = p.product;

        const dose = product?.variants?.[0]?.sku ?? null;

        //
        return {
          id: p.id,
          productId: product?.id ?? null,
          name: product?.name ?? null,
          formulation: product?.formulation ?? null,
          dose,
          image: product?.thumbnail?.file ?? null,
        };
      }) ?? [],

    benefits: [
      ...new Set(
        currentStage.products?.flatMap((p: any) => {
          if (!p.product?.benefits) return [];
          return String(p.product.benefits)
            .split(/[\n,]/)
            .map((b: string) => b.trim())
            .filter(Boolean);
        }) ?? [],
      ),
    ],
  };

  return apiResponse(res, 200, data, "Crop stages fetched successfully");
};

export const getDarkStoreInventory = async (req: any, res: Response) => {
  try {
    const sellerId = Number(req?.user?.userId);
    if (!sellerId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const categoryId = req.query?.category_id
      ? Number(req.query.category_id)
      : null;
    const search =
      typeof req.query?.search === "string" ? req.query.search.trim() : "";
    const result = await getDarkStoreInventoryService({
      sellerId,
      categoryId: categoryId && Number.isFinite(categoryId) ? categoryId : null,
      search,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDarkStoreProductSearch = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const categoryId = req.query?.category_id
      ? Number(req.query.category_id)
      : null;
    const search =
      typeof req.query?.search === "string" ? req.query.search.trim() : "";
    const limitRaw = req.query?.limit ? Number(req.query.limit) : undefined;

    const result = await getDarkStoreProductSearchService({
      userId,
      search: search || undefined,
      categoryId:
        categoryId != null && Number.isFinite(categoryId) ? categoryId : null,
      limit: limitRaw,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDarkStoreProfile = async (req: any, res: Response) => {
  try {
    const loginUserId = Number(req?.user?.userId);
    if (!loginUserId || Number.isNaN(loginUserId)) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const result = await getDarkStoreProfileService(loginUserId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
