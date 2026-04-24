import cluster from "cluster";
import { logger } from "../utils/logger";
import {
  syncFacebookAdsFromGraph,
  syncFacebookAdsThenAllLeads,
  syncFacebookLeadsFromDbForms,
} from "../services/facebookSync.service";

let started = false;
/** While true, a second tick does not start (avoids double load / rate limits). */
let syncInProgress = false;

const envTruthy = (v: string | undefined) =>
  ["1", "true", "yes", "on"].includes(String(v ?? "").trim().toLowerCase());

/** In cluster mode, only worker id 1 runs the scheduler. */
function shouldAttachScheduler(): boolean {
  if (cluster.isWorker && cluster.worker && cluster.worker.id !== 1) {
    return false;
  }
  return true;
}

const MIN_INTERVAL_MS = 60_000;
const MAX_MINUTES = 10_080; // 7 din

/** Parse interval: prefer `FACEBOOK_SYNC_INTERVAL_MINUTES`, else ms (>= 60000). */
function getIntervalMs(): number {
  const rawMin = process.env.FACEBOOK_SYNC_INTERVAL_MINUTES?.trim();
  if (rawMin) {
    const mins = Number.parseInt(rawMin, 10);
    if (Number.isFinite(mins) && mins >= 1 && mins <= MAX_MINUTES) {
      return mins * 60_000;
    }
    logger.warn(
      { FACEBOOK_SYNC_INTERVAL_MINUTES: rawMin },
      `Invalid FACEBOOK_SYNC_INTERVAL_MINUTES (1–${MAX_MINUTES}) — using default 60 min`,
    );
    return 60 * 60_000;
  }

  const rawMs = process.env.FACEBOOK_SYNC_INTERVAL_MS?.trim();
  if (rawMs) {
    const n = Number.parseInt(rawMs, 10);
    if (!Number.isFinite(n) || n < 1) {
      logger.warn({ FACEBOOK_SYNC_INTERVAL_MS: rawMs }, "Invalid — using default 3600000 ms (1 h)");
      return 3_600_000;
    }
    if (n >= MIN_INTERVAL_MS) return n;
    // Values below 60000 ms are treated as minutes (e.g. 180 → 180 min).
    if (n <= MAX_MINUTES) {
      const ms = n * 60_000;
      logger.info(
        { FACEBOOK_SYNC_INTERVAL_MS: rawMs, interpretedMinutes: n, intervalMs: ms },
        "FACEBOOK_SYNC_INTERVAL_MS < 60000: treating value as minutes (use >= 60000 for milliseconds)",
      );
      return ms;
    }
    logger.warn(
      { FACEBOOK_SYNC_INTERVAL_MS: rawMs },
      "Invalid FACEBOOK_SYNC_INTERVAL_MS (use ms >= 60000 or minutes 1–10080); using default 3600000",
    );
  }
  return 3_600_000;
}

/**
 * Periodic Facebook sync via native setInterval.
 * Each tick runs async (setImmediate); overlap guard prevents concurrent runs.
 */
export function startFacebookSyncCron(): void {
  if (started) return;
  if (!shouldAttachScheduler()) {
    logger.info(
      { workerId: cluster.worker?.id },
      "Facebook sync scheduler skipped (non-leader cluster worker)",
    );
    return;
  }

  if (!envTruthy(process.env.FACEBOOK_SYNC_CRON_ENABLED)) {
    return;
  }

  started = true;
  const intervalMs = getIntervalMs();
  const job = (process.env.FACEBOOK_SYNC_CRON_JOB || "pipeline").toLowerCase();

  const runJob = async (): Promise<void> => {
    if (syncInProgress) {
      logger.warn(
        "facebook-sync-scheduler skipped: previous run still in progress",
      );
      return;
    }
    syncInProgress = true;
    try {
      logger.info({ type: job }, "facebook-sync-scheduler tick");
      if (job === "ads") {
        const r = await syncFacebookAdsFromGraph();
        logger.info({ ads: r }, "facebook-sync-scheduler ads done");
      } else if (job === "leads") {
        const r = await syncFacebookLeadsFromDbForms({ syncAll: true });
        if (r.formErrors && Object.keys(r.formErrors).length > 0) {
          logger.warn(
            { formErrors: r.formErrors },
            "facebook-sync-scheduler: one or more lead forms failed (invalid/stale form id or token permissions); see formErrors",
          );
        }
        logger.info({ leads: r }, "facebook-sync-scheduler leads done");
      } else if (job === "pipeline") {
        const r = await syncFacebookAdsThenAllLeads();
        const fe = r.leads?.formErrors;
        if (fe && Object.keys(fe).length > 0) {
          logger.warn(
            { formErrors: fe },
            "facebook-sync-scheduler: one or more lead forms failed; other forms synced successfully; see formErrors",
          );
        }
        logger.info({ pipeline: r }, "facebook-sync-scheduler pipeline done");
      } else {
        logger.warn(
          { job },
          "FACEBOOK_SYNC_CRON_JOB must be pipeline|ads|leads — skip",
        );
      }
    } catch (e) {
      logger.error({ err: e }, "facebook-sync-scheduler failed");
    } finally {
      syncInProgress = false;
    }
  };

  setInterval(() => {
    setImmediate(() => {
      void runJob();
    });
  }, intervalMs);

  logger.info(
    {
      intervalMs,
      intervalMinutes: Math.round(intervalMs / 60_000),
      job,
    },
    "Facebook sync scheduler enabled (long-lived token must exist in DB)",
  );
}
