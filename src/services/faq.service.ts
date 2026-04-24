import { prisma } from "../prisma";

interface QueryParams {
  page?: string | number;
  limit?: string | number;
  status?: "ACTIVE" | "INACTIVE";
  search?: string;
}

interface FaqInput {
  question: string;
  answer: string;
  categories?: string;
  status?: "ACTIVE" | "INACTIVE";
  icon?: number;
}

export const createFaq = async (data: FaqInput) => {
  return await prisma.faq.create({
    data: {
      question: data.question,
      answer: data.answer,
      categories: data.categories ?? null,
      status: data.status ?? "ACTIVE",
      icon: data.icon ?? 0,
    },
  });
};

export const getAllFaqs = async (params: QueryParams) => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  const where: any = {};

  if (params.status) {
    where.status = params.status;
  }

  if (params.search) {
    where.OR = [
      { question: { contains: params.search, mode: "insensitive" } },
      { answer: { contains: params.search, mode: "insensitive" } },
    ];
  }

  const [faqs, total] = await Promise.all([
    prisma.faq.findMany({
      where,
      orderBy: { id: "desc" },
      skip,
      take: limit,
    }),
    prisma.faq.count({ where }),
  ]);

  return {
    data: faqs,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const getFaqById = async (id: number) => {
  const faq = await prisma.faq.findUnique({ where: { id } });
  if (!faq) throw new Error("FAQ not found");
  return faq;
};

export const updateFaq = async (id: number, data: Partial<FaqInput>) => {
  const existing = await prisma.faq.findUnique({ where: { id } });
  if (!existing) throw new Error("FAQ not found");

  return await prisma.faq.update({
    where: { id },
    data: {
      ...(data.question !== undefined && { question: data.question }),
      ...(data.answer !== undefined && { answer: data.answer }),
      ...(data.categories !== undefined && { categories: data.categories }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.icon !== undefined && { icon: data.icon }),
    },
  });
};

export const deleteFaq = async (id: number) => {
  const existing = await prisma.faq.findUnique({ where: { id } });
  if (!existing) throw new Error("FAQ not found");

  await prisma.faq.delete({ where: { id } });
  return { message: "FAQ deleted successfully" };
};

interface QuestionAnswerInput {
  question: string;
  answer: string;
  status?: "ACTIVE" | "INACTIVE";
  icon?: number;
}

export const createQuestionAnswer = async (data: QuestionAnswerInput) => {
  return await prisma.questionAndAnswer.create({
    data: {
      question: data.question,
      answer: data.answer,
      status: data.status ?? "ACTIVE",
      icon: data.icon ?? 0,
    },
  });
};

export const getAllQuestionAnswer = async (params: QueryParams) => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  const where: any = {};

  if (params.status) {
    where.status = params.status;
  }

  if (params.search) {
    where.OR = [
      { question: { contains: params.search, mode: "insensitive" } },
      { answer: { contains: params.search, mode: "insensitive" } },
    ];
  }

  const [records, total] = await Promise.all([
    prisma.questionAndAnswer.findMany({
      where,
      orderBy: { id: "desc" },
      skip,
      take: limit,
    }),
    prisma.questionAndAnswer.count({ where }),
  ]);

  return {
    data: records,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const getQuestionAnswerById = async (id: number) => {
  const record = await prisma.questionAndAnswer.findUnique({ where: { id } });
  if (!record) throw new Error("Question & Answer not found");
  return record;
};

export const updateQuestionAnswer = async (
  id: number,
  data: Partial<QuestionAnswerInput>,
) => {
  const existing = await prisma.questionAndAnswer.findUnique({ where: { id } });
  if (!existing) throw new Error("Question & Answer not found");

  return await prisma.questionAndAnswer.update({
    where: { id },
    data: {
      ...(data.question !== undefined && { question: data.question }),
      ...(data.answer !== undefined && { answer: data.answer }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.icon !== undefined && { icon: data.icon }),
    },
  });
};

export const deleteQuestionAnswer = async (id: number) => {
  const existing = await prisma.questionAndAnswer.findUnique({ where: { id } });
  if (!existing) throw new Error("Question & Answer not found");

  await prisma.questionAndAnswer.delete({ where: { id } });
  return { message: "Question & Answer deleted successfully" };
};
