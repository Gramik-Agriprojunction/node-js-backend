import { prisma } from "../prisma";

export const getMyCropsDataService = async (userId: number) => {
  const DEFAULT_CROP_ICON =
    "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1774174828577_wheat.webp";

  const [crops, user] = await Promise.all([
    prisma.crop.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        image: { select: { file: true } },
        icon: { select: { file: true } },
        varieties: { select: { id: true, name: true } },
      },
      orderBy: { id: "desc" },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        userCrops: {
          where: { isCurrent: true },
          include: {
            crop: { select: { id: true, name: true } },
            selectedVarieties: {
              include: {
                variety: { select: { id: true, name: true } },
              },
            },
            land: true,
          },
        },
      },
    }),
  ]);

  if (!user) {
    return {
      allCrops: [],
      selectedCrops: [],
    };
  }

  const selectedCropMap = new Map<number, any>();

  for (const uc of user.userCrops ?? []) {
    const cropForSelected = crops.find((c: any) => c.id === uc.cropId);
    if (!cropForSelected) continue;

    const cropNameNorm = (cropForSelected.name ?? "")
      .toString()
      .trim()
      .toLowerCase();
    if (
      cropNameNorm === "all crops ( सभी फसलें )" ||
      cropNameNorm.includes("all crops")
    ) {
      continue;
    }

    const cropVarieties = (cropForSelected.varieties ?? []).map((v: any) => ({
      id: v.id,
      name: v.name,
    }));

    const relationVarieties = (uc as any).selectedVarieties
      ? (uc as any).selectedVarieties
          .map((sv: any) => sv?.variety)
          .filter(Boolean)
          .map((v: any) => ({ id: v.id, name: v.name }))
      : [];

    // Strict source: only `user_crop_varieties` relation.
    const finalMatchedVarieties = relationVarieties;

    const existingSelected = selectedCropMap.get(cropForSelected.id);
    if (!existingSelected) {
      selectedCropMap.set(cropForSelected.id, {
        id: cropForSelected.id,
        name: cropForSelected.name,
        icon:
          cropForSelected.icon?.file ??
          cropForSelected.image?.file ??
          DEFAULT_CROP_ICON,
        varieties: [...finalMatchedVarieties],
        varietyIds: finalMatchedVarieties.map((v: any) => v.id),
        sowingDate: uc.sowingDate ?? null,
        sowingArea: uc.sowingArea ?? null,
      });
      continue;
    }

    for (const variety of finalMatchedVarieties) {
      if (!existingSelected.varietyIds.includes(variety.id)) {
        existingSelected.varietyIds.push(variety.id);
        existingSelected.varieties.push(variety);
      }
    }

    if (!existingSelected.sowingDate && uc.sowingDate) {
      existingSelected.sowingDate = uc.sowingDate;
    }

    if (existingSelected.sowingArea == null && uc.sowingArea != null) {
      existingSelected.sowingArea = uc.sowingArea;
    }
  }

  const normalizedAllCrops = crops.filter((c: any) => {
    const cropNameNorm = (c.name ?? "").toString().trim().toLowerCase();
    return !(
      cropNameNorm === "all crops ( सभी फसलें )" ||
      cropNameNorm.includes("all crops")
    );
  });

  const allCrops = normalizedAllCrops.map((c: any) => ({
    id: c.id,
    name: c.name,
    icon: c.icon?.file ?? c.image?.file ?? DEFAULT_CROP_ICON,
    varieties: (c.varieties ?? []).map((v: any) => ({
      id: v.id,
      name: v.name,
    })),
  }));

  const selectedCropsFiltered = Array.from(selectedCropMap.values()).map(
    (crop: any) => ({
      ...crop,
      varieties: crop.varieties ?? [],
    }),
  );

  return { allCrops, selectedCrops: selectedCropsFiltered };
};
