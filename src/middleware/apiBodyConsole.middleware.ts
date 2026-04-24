import { Request, Response, NextFunction } from "express";
type RequestWithRawBody = Request & { rawBody?: string };

const tryParseJsonString = (value: string) => {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const normalizeBodyForLog = (body: unknown) => {
  if (body == null) return null;

  if (typeof body === "string") {
    return tryParseJsonString(body);
  }

  if (Array.isArray(body)) {
    return body.map((item) =>
      typeof item === "string" ? tryParseJsonString(item) : item,
    );
  }

  if (typeof body === "object") {
    const entries = Object.entries(body as Record<string, unknown>).map(
      ([key, value]) => [
        key,
        typeof value === "string" ? tryParseJsonString(value) : value,
      ],
    );
    return Object.fromEntries(entries);
  }

  return body;
};

export const apiBodyConsoleLogger = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  // Log at response finish so route-level parsers (e.g. multer) have already populated req.body.
  res.on("finish", () => {
    try {
      const endpoint = (req.originalUrl ?? req.url ?? "").trim();
      const method = req.method;
      const normalizedBody = normalizeBodyForLog(req.body);
      const normalizedQuery = normalizeBodyForLog(req.query ?? {});
      const normalizedParams = normalizeBodyForLog(req.params ?? {});
      const rawBody = (req as RequestWithRawBody).rawBody ?? null;
      const payload =
        normalizedBody != null &&
        (typeof normalizedBody !== "object" ||
          Object.keys(normalizedBody as Record<string, unknown>).length > 0)
          ? normalizedBody
          : rawBody && String(rawBody).trim()
            ? tryParseJsonString(rawBody)
            : Object.keys(normalizedQuery as Record<string, unknown>).length > 0
              ? { query: normalizedQuery }
              : Object.keys(normalizedParams as Record<string, unknown>).length > 0
                ? { params: normalizedParams }
                : {};

      console.log(">>>>>>>>>>>>>>>>>>>>>>>>");
      console.log(`api url:- ${endpoint}`);
      console.log(`method:- ${method}`);
      console.log(`body:${JSON.stringify(payload)}`);
      console.log(">>>>>>>>>>>>>>>>>>>>>>>>");
    } catch {
      // Never break request lifecycle due to logging error.
    }
  });

  next();
};
