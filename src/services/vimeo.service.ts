import axios from "axios";

type VimeoUploadResult = {
  success: boolean;
  message?: string;
  videoUri?: string;
  videoLink?: string;
  raw?: unknown;
};

type VimeoFetchItem = {
  id: string;
  name: string;
  thumb: string | null;
  hlsUrl: string | null;
  mp4Url: string | null;
  embedUrl: string;
  duration: number | null;
};

const VIMEO_API = "https://api.vimeo.com";

export const uploadVideoToVimeo = async (
  fileBuffer: Buffer,
  title = "",
  description = "",
): Promise<VimeoUploadResult> => {
  const tokenCandidates = [
    process.env.VIMEO_TOKEN,
    process.env.VIMEO_ACCESS_TOKEN,
  ]
    .map((token) => token?.trim())
    .filter((token): token is string => Boolean(token));
    if (tokenCandidates.length === 0) {
    return {
      success: false,
      message: "VIMEO_TOKEN/VIMEO_ACCESS_TOKEN is missing",
    };
  }

  let lastErrorMessage = "Vimeo upload failed";

  for (const accessToken of tokenCandidates) {
    try {
      const createRes = await axios.post<any>(
        `${VIMEO_API}/me/videos`,
        {
          upload: {
            approach: "tus",
            size: fileBuffer.length,
          },
          name: title,
          description,
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        },
      );

      const uploadLink: string | undefined =
        createRes.data?.upload?.upload_link;
      const uri: string | undefined = createRes.data?.uri;

      if (!uploadLink || !uri) {
        lastErrorMessage = "Invalid Vimeo upload response";
        continue;
      }

      await axios.patch(uploadLink, fileBuffer, {
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Offset": "0",
          "Content-Type": "application/offset+octet-stream",
          "Content-Length": String(fileBuffer.length),
        },
      });

      return {
        success: true,
        videoUri: uri.replace("/videos/", ""),
        videoLink: `https://vimeo.com${uri}`,
        raw: createRes.data,
      };
    } catch (error: any) {
      lastErrorMessage =
        error?.response?.data?.error || error?.message || "Vimeo upload failed";
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
  };
};

export const fetchVimeoVideos = async (
  perPage = 100,
): Promise<{
  success: boolean;
  message?: string;
  data?: { shorts: VimeoFetchItem[]; feed: VimeoFetchItem[] };
}> => {
  const tokenCandidates = [
    process.env.VIMEO_TOKEN,
    process.env.VIMEO_ACCESS_TOKEN,
  ]
    .map((token) => token?.trim())
    .filter((token): token is string => Boolean(token));
    if (tokenCandidates.length === 0) {
    return {
      success: false,
      message: "VIMEO_TOKEN/VIMEO_ACCESS_TOKEN is missing",
    };
  }

  let lastErrorMessage = "Failed to fetch Vimeo videos";

  for (const accessToken of tokenCandidates) {
    try {
      const response = await axios.get<any>(`${VIMEO_API}/me/videos`, {
        params: {
          per_page: perPage,
          fields: "uri,name,pictures.sizes,player_embed_url,files,duration",
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const videos = Array.isArray(response?.data?.data)
        ? response.data.data
        : [];
      const allVideos: VimeoFetchItem[] = videos.map((v: any) => {
        const uri: string = String(v?.uri ?? "");
        const id = uri.split("/").filter(Boolean).pop() ?? "";

        const sizes = Array.isArray(v?.pictures?.sizes) ? v.pictures.sizes : [];
        const thumb =
          sizes.length > 0 ? (sizes[sizes.length - 1]?.link ?? null) : null;

        const files = Array.isArray(v?.files) ? v.files : [];
        const mp4Candidates = files
          .filter(
            (f: any) =>
              typeof f?.link === "string" &&
              typeof f?.mime_type === "string" &&
              f.mime_type.includes("mp4"),
          )
          .sort(
            (a: any, b: any) => Number(b?.height ?? 0) - Number(a?.height ?? 0),
          );
        const mp4Url = mp4Candidates[0]?.link ?? null;

        const hls = files.find(
          (f: any) =>
            typeof f?.link === "string" &&
            typeof f?.mime_type === "string" &&
            (f.mime_type.includes("application/x-mpegURL") ||
              f.link.includes(".m3u8")),
        );
        const hlsUrl = hls?.link ?? null;

        const base =
          typeof v?.player_embed_url === "string" &&
          v.player_embed_url.length > 0
            ? v.player_embed_url
            : `https://player.vimeo.com/video/${id}`;
        const embedUrl = `${base}?autoplay=1&muted=1&controls=1&loop=1&playsinline=1&title=0&byline=0&portrait=0&fullscreen=0`;

        return {
          id,
          name: String(v?.name ?? ""),
          thumb,
          hlsUrl,
          mp4Url,
          embedUrl,
          duration: Number.isFinite(Number(v?.duration))
            ? Number(v.duration)
            : null,
        };
      });

      const shorts = allVideos.filter(
        (item) => item.duration !== null && item.duration <= 90,
      );
      const feed = allVideos.filter(
        (item) => item.duration === null || item.duration > 90,
      );

      return { success: true, data: { shorts, feed } };
    } catch (error: any) {
      lastErrorMessage =
        error?.response?.data?.error ||
        error?.message ||
        "Failed to fetch Vimeo videos";
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
  };
};
