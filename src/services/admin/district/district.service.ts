import { prisma } from "../../../prisma";

export const getDistrictsByStateService = async (stateId: number) => {
  const state = await prisma.state.findUnique({
    where: { id: stateId },
    select: {
      id: true,
      name: true,
      districts: {
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      },
    },
  });

  if (!state) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "State not found",
    };
  }

  const districts = state.districts.map((d) => ({
    id: d.id,
    name: d.name,
    stateId: state.id,
    stateName: state.name,
  }));

  return {
    status: true,
    statusCode: 200,
    data: {
      stateId: state.id,
      stateName: state.name,
      districts,
    },
    msg: "District list fetched successfully",
  };
};

export const getPincodesByStateDistrictService = async (
  stateId: number,
  districtId: number,
) => {
  const district = await prisma.district.findFirst({
    where: {
      id: districtId,
      stateId,
    },
    select: {
      id: true,
      name: true,
      state: { select: { id: true, name: true } },
    },
  });

  if (!district?.state) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "State/District combination not found",
    };
  }

  const postOfficeRows = await prisma.postOffice.findMany({
    where: { stateId, districtId },
    select: { pincode: true },
    orderBy: { pincode: "asc" },
  });

  const pincodes = Array.from(
    new Set(
      postOfficeRows
        .map((row) => Number(row.pincode))
        .filter((pincode) => Number.isFinite(pincode)),
    ),
  );

  return {
    status: true,
    statusCode: 200,
    data: {
      stateId: district.state.id,
      stateName: district.state.name,
      districtId: district.id,
      districtName: district.name,
      pincodes,
    },
    msg: "Pincode list fetched successfully",
  };
};
