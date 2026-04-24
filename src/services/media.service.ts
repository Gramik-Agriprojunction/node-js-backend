import path from "path";
import { prisma } from "../prisma";
import { getImageUrl } from "../config/helper";

interface ListQuery {
  search?: string;
  page?: number | string;
  limit?: number | string;
}

interface FormattedMedia {
  id: number;
  name: string;
  file: string | null;
}

interface ListData {
  media: FormattedMedia[];
  totalRecords: number;
  totalPages: number;
  currentPage: number;
}

interface StoreBody {
  files?: string[];
  name?: string;
}

interface MediaCreationData {
  name: string | null;
  file: string;
}

interface ServiceResponse<T = unknown> {
  status: boolean;
  statusCode: number;
  message: string;
  data: T;
}

export const list = async (
  reqBody: ListQuery,
): Promise<ServiceResponse<ListData | {}>> => {
  try {
    const { search, page = 1, limit = 20 } = reqBody;

    const parsedPage = Number(page);
    const parsedLimit = Number(limit);
    const offset = (parsedPage - 1) * parsedLimit;

    const whereCondition = search ? { name: { contains: search } } : {};

    const [medias, count] = await prisma.$transaction([
      prisma.media.findMany({
        where: whereCondition,
        take: parsedLimit,
        skip: offset,
        orderBy: { created_at: "desc" },
      }),
      prisma.media.count({ where: whereCondition }),
    ]);

    const formattedMedias: FormattedMedia[] = medias.map((media) => ({
      id: media.id,
      name: media.name ?? "",
      file: getImageUrl(media.file),
    }));

    return {
      status: true,
      statusCode: 200,
      message: "Data retrieved successfully.",
      data: {
        media: formattedMedias,
        totalRecords: count,
        totalPages: Math.ceil(count / parsedLimit),
        currentPage: parsedPage,
      },
    };
  } catch (error) {
        return {
      status: false,
      statusCode: 500,
      message: "Something went wrong while retrieving media.",
      data: {},
    };
  }
};

export const store = async (reqBody: StoreBody): Promise<ServiceResponse> => {
  try {
    const files: string[] = reqBody.files ?? [];

    if (files.length === 0) {
      return {
        status: false,
        statusCode: 400,
        message: "No files to upload.",
        data: {},
      };
    }
    const media = await Promise.all(
      files.map((fileUrl) =>
        prisma.media.create({
          data: {
            name: reqBody.name ?? null,
            file: fileUrl,
          },
        }),
      ),
    );

    return {
      status: true,
      statusCode: 201,
      message: "Media Created Successfully.",
      data: media,
    };
  } catch (error) {
        return {
      status: false,
      statusCode: 500,
      message: "Something went wrong during Media creation.",
      data: {},
    };
  }
};
export const softDeleteMultiple = async (
  mediaIds: number[],
): Promise<ServiceResponse> => {
  try {
    const mediaItems = await prisma.media.findMany({
      where: { id: { in: mediaIds } },
    });

    if (mediaItems.length === 0) {
      return {
        status: false,
        statusCode: 404,
        message: "No media found with the provided IDs.",
        data: {},
      };
    }
    await prisma.media.deleteMany({
      where: { id: { in: mediaIds } },
    });

    return {
      status: true,
      statusCode: 200,
      message: "Selected media items deleted successfully.",
      data: {},
    };
  } catch (error) {
        return {
      status: false,
      statusCode: 500,
      message: "Something went wrong during media deletion.",
      data: {},
    };
  }
};

export const validateMediaIds = async (
  imageIds: number[],
): Promise<number[]> => {
  try {
    const mediaImages = await prisma.media.findMany({
      where: { id: { in: imageIds } },
      select: { id: true },
    });

    const foundIds: number[] = mediaImages.map((image) => image.id);
    const missingIds: number[] = imageIds.filter(
      (id) => !foundIds.includes(Number(id)),
    );

    return missingIds;
  } catch (err) {
    throw err;
  }
};

export default { list, store, softDeleteMultiple, validateMediaIds };
