import { prisma } from "../prisma";
import { logger } from "../utils/logger";

export const connectDB = async () => {
  try {
    await prisma.$connect();
    logger.info("PostgreSQL connected");
  } catch (err) {
    logger.error({ err }, "DB connection failed");
    process.exit(1);
  }
};
