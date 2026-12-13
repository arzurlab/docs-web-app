import os from "node:os";
import { Worker } from "bullmq";
import { QUEUE_NAMES, getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import {
  type BullJobPayload,
  checkPythonAiHealth,
  createBullRedisConnection,
  runProcessingJobById,
  shutdownWarmAiWorker,
} from "@ekasaar/processing";

const cfg = getAppConfig();
const aiWorkerId = `ai-worker-${os.hostname()}-${process.pid}`;

async function startAiWorker(): Promise<void> {
  if (!cfg.queue.redisUrl) {
    console.error("REDIS_URL is required to run the dedicated BullMQ AI worker daemon.");
    process.exit(1);
  }

  const aiHealth = await checkPythonAiHealth();
  console.log(`[${aiWorkerId}] AI segmentation health:`, aiHealth);

  const connection = createBullRedisConnection();
  const worker = new Worker<BullJobPayload>(
    QUEUE_NAMES.AI_BG_REMOVAL,
    async (bullJob) => {
      await runProcessingJobById(bullJob.data.jobId, aiWorkerId);
    },
    {
      connection: connection as never,
      concurrency: cfg.queue.aiWorkerConcurrency,
    },
  );

  const publishAiHeartbeat = async () => {
    const latestHealth = await checkPythonAiHealth();
    await prisma.systemSetting.upsert({
      where: { key: `worker.heartbeat.${aiWorkerId}` },
      update: {
        valueJson: {
          workerId: aiWorkerId,
          type: "ai-worker",
          queues: [QUEUE_NAMES.AI_BG_REMOVAL],
          concurrency: cfg.queue.aiWorkerConcurrency,
          aiAvailable: latestHealth.available,
          aiEngine: latestHealth.engine,
          aiDetails: latestHealth.details,
          updatedAt: new Date().toISOString(),
        },
      },
      create: {
        key: `worker.heartbeat.${aiWorkerId}`,
        category: "worker-health",
        description: "Live BullMQ AI segmentation worker heartbeat",
        valueJson: {
          workerId: aiWorkerId,
          type: "ai-worker",
          queues: [QUEUE_NAMES.AI_BG_REMOVAL],
          concurrency: cfg.queue.aiWorkerConcurrency,
          aiAvailable: latestHealth.available,
          aiEngine: latestHealth.engine,
          aiDetails: latestHealth.details,
          updatedAt: new Date().toISOString(),
        },
      },
    });
  };

  await publishAiHeartbeat();
  const timer = setInterval(() => {
    publishAiHeartbeat().catch(() => undefined);
  }, 45_000);

  worker.on("completed", (job) => {
    console.log(`[${aiWorkerId}] Completed AI job ${job.id}`);
  });
  worker.on("failed", (job, err) => {
    console.error(`[${aiWorkerId}] Failed AI job ${job?.id}:`, err.message);
  });

  console.log(
    `[${aiWorkerId}] Listening on ${QUEUE_NAMES.AI_BG_REMOVAL} (concurrency=${cfg.queue.aiWorkerConcurrency})`,
  );

  const shutdown = async () => {
    clearInterval(timer);
    shutdownWarmAiWorker();
    await worker.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startAiWorker().catch((err) => {
  console.error("Fatal AI worker startup error:", err);
  process.exit(1);
});
