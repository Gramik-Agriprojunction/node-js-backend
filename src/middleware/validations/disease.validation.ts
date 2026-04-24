import { Request, Response, NextFunction } from "express";
import { apiResponse } from "../../config/helper";
const { check, body, validationResult } = require("express-validator");

export const diseaseValidation = [
  check("diseaseName")
    .notEmpty()
    .withMessage("Disease name is required")
    .isString()
    .withMessage("Disease name must be a string"),

  (req: Request, res: Response, next: NextFunction): void => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const errorArray = errors.array();
      apiResponse(
        res,
        400,
        { errors: errors.array() || [] },
        errors.array()[0]?.msg || "",
      );
      return;
    }

    next();
  },
];
