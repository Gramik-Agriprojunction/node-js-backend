import "dotenv/config";
import cluster from "cluster";
import os from "os";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import { config } from "./config";
import { connectDB } from "./db";
import { apiBodyConsoleLogger } from "./middleware/apiBodyConsole.middleware";
import { globalRateLimit } from "./middleware/rateLimit.middleware";
import { errorHandler, notFound } from "./middleware/error.middleware";
import { logger } from "./utils/logger";
import routes from "./routes/index";
import { startFacebookSyncCron } from "./schedulers/facebookSync.scheduler";

const app = express();
app.use(helmet());
app.use(cors());
app.use(
  compression({
    // Avoid gzip on Excel exports — binary + some clients mishandle decompression.
    filter: (req, res) => {
      const p = String(req.path ?? "");
      if (p.includes("/order/export")) return false;
      return compression.filter(req, res);
    },
  }),
);
const captureRawBody = (req: any, _res: any, buf: Buffer) => {
  if (buf && buf.length > 0) {
    req.rawBody = buf.toString("utf8");
  }
};
app.use(express.json({ limit: "10mb", verify: captureRawBody }));
app.use(
  express.urlencoded({ extended: true, limit: "10mb", verify: captureRawBody }),
);
app.use(apiBodyConsoleLogger);
//app.use(globalRateLimit);

app.use("/api/v1", routes);
app.use(notFound);
app.use(errorHandler);

const getWorkerCount = () => {
  const configuredCount = Number(process.env.CLUSTER_WORKERS ?? 0);
  if (Number.isInteger(configuredCount) && configuredCount > 0) {
    return configuredCount;
  }
  return os.cpus().length;
};

const shouldUseCluster = () => {
  const enabled = String(process.env.ENABLE_CLUSTER ?? "").trim().toLowerCase();
  if (["1", "true", "yes"].includes(enabled)) return true;
  if (["0", "false", "no"].includes(enabled)) return false;
  return config.app.env === "production";
};

const start = async (): Promise<void> => {
  await connectDB();

  app.listen(config.app.port, () => {
    logger.info(
      [
        "========================================",
        `  ${config.app.name} - ${config.app.env.toUpperCase()}`,
        `  Server running on port ${config.app.port}`,
        "  Services: PostgreSQL",
        "========================================",
      ].join("\n"),
    );
    startFacebookSyncCron();
  });
};

if (shouldUseCluster() && cluster.isPrimary) {
  const workerCount = getWorkerCount();

  logger.info(`Starting cluster mode with ${workerCount} workers`);

  for (let index = 0; index < workerCount; index += 1) {
    cluster.fork();
  }

  cluster.on("exit", (worker) => {
    logger.error(`Worker ${worker.process.pid} exited. Restarting...`);
    cluster.fork();
  });
} else {
  start().catch((err) => {
    logger.error("Failed to start server:", err);
    process.exit(1);
  });
}

export default app;
