import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  findAll,
  findOne,
  create,
  update,
  remove,
} from "../../services/target.service";

export const getTargets = async (req: Request, res: Response) => {
  const resData = await findAll(req.query);
  apiResponse(
    res,
    200,
    {
      items: resData.data,
      meta: resData.meta,
    },
    "Target list",
  );
};

export const getTarget = async (req: Request, res: Response) => {
  const { id } = req.params;
  const resData = await findOne(Number(id));
  apiResponse(res, resData.statusCode, resData.data, resData.msg);
};

export const createTarget = async (req: any, res: Response) => {
  req.body = { ...req.body, addedId: req?.user?.userId };
  const resData = await create(req.body);
  apiResponse(res, resData.statusCode, resData.data, resData.msg);
};

export const updateTarget = async (req: any, res: Response) => {
  req.body = { ...req.body, addedId: req?.user?.userId };
  const { id } = req.params;
  const resData = await update(Number(id), req.body);
  apiResponse(res, resData.statusCode, resData.data, resData.msg);
};

export const deleteTarget = async (req: Request, res: Response) => {
  const { id } = req.params;
  const resData = await remove(Number(id));
  apiResponse(res, resData.statusCode, resData.data, resData.msg);
};
