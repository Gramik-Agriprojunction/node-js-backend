import { Request, Response, NextFunction } from "express";
import { ZodSchema, ZodError } from "zod";

export const validate =
  (schema: ZodSchema) =>
  (req: Request, res: Response, next: NextFunction): void => {
    try {
      req.body = schema.parse(req.body ?? {});
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const first = error.issues[0];
        const path = first?.path ?? [];
        const validation_key =
          path.length > 0 ? path.map(String).join(".") : null;
        res.status(400).json({
          success: false,
          message: first.message,
          validation_key,
        });
        return;
      }
      next(error);
    }
  };
