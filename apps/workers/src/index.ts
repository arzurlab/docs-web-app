import os from "node:os";
import { Worker } from "bullmq";
import { QUEUE_NAMES, getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import {
  type BullJobPayload,
  createBullRedisConnection,
  runExpiredResourcesCleanup,
  runProcessingJobById,
} from "@ekasaar/processing";

const cfg = getAppConfig();
const workerHostId = `doc-worker-${os.hostname()}-${process.pid}`;

const HANDLED_QUEUES = [
  QUEUE_NAMES.DOCUMENT,
  QUEUE_NAMES.CONVERSION,
  QUEUE_NAMES.IMAGE,
  QUEUE_NAMES.OCR,
  QUEUE_NAMES.CLEANUP,
];

async function publishHeartbeat(activeQueues: string[]): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { key: `worker.heartbeat.${workerHostId}` },
    update: {
      valueJson: {
        workerId: workerHostId,
        type: "document-worker",
        queues: activeQueues,
        concurrency: cfg.queue.workerConcurrency,
        updatedAt: new Date().toISOString(),
      },
    },
    create: {
      key: `worker.heartbeat.${workerHostId}`,
      category: "worker-health",
      description: "Live BullMQ document worker heartbeat",
      valueJson: {
        workerId: workerHostId,
        type: "document-worker",
        queues: activeQueues,
        concurrency: cfg.queue.workerConcurrency,
        updatedAt: new Date().toISOString(),
      },
    },
  });
}

async function startWorkers(): Promise<void> {
  if (!cfg.queue.redisUrl) {
    console.error("REDIS_URL is required to run the standalone BullMQ worker daemon.");
    process.exit(1);
  }

  console.log(`[${workerHostId}] Connecting to Redis (${cfg.queue.redisUrl})...`);
  const workers: Worker<BullJobPayload>[] = [];

  for (const queueName of HANDLED_QUEUES) {
    const connection = createBullRedisConnection();
    const worker = new Worker<BullJobPayload>(
      queueName,
      async (bullJob) => {
        if (queueName === QUEUE_NAMES.CLEANUP) {
          await runExpiredResourcesCleanup();
          return;
        }
        await runProcessingJobById(bullJob.data.jobId, workerHostId);
      },
      {
        connection: connection as never,
        concurrency: cfg.queue.workerConcurrency,
      },
    );

    worker.on("completed", (job) => {
      console.log(`[${workerHostId}] Completed ${queueName} job ${job.id}`);
    });
    worker.on("failed", (job, err) => {
      console.error(`[${workerHostId}] Failed ${queueName} job ${job?.id}:`, err.message);
    });

    workers.push(worker);
  }

  await publishHeartbeat(HANDLED_QUEUES);
  const heartbeatTimer = setInterval(() => {
    publishHeartbeat(HANDLED_QUEUES).catch(() => undefined);
    runExpiredResourcesCleanup().catch(() => undefined);
  }, 45_000);

  console.log(
    `[${workerHostId}] Active on queues: ${HANDLED_QUEUES.join(", ")} (concurrency=${cfg.queue.workerConcurrency})`,
  );

  const shutdown = async () => {
    clearInterval(heartbeatTimer);
    console.log(`[${workerHostId}] Gracefully shutting down workers...`);
    await Promise.all(workers.map((w) => w.close()));
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startWorkers().catch((err) => {
  console.error("Fatal worker startup error:", err);
  process.exit(1);
});
