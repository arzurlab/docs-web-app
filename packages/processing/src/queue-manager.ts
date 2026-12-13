import net from "node:net";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { QUEUE_NAMES, type QueueName, getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import { runProcessingJobById, triggerLocalJobAbort } from "./job-runner";

export interface BullJobPayload {
  jobId: string;
  toolSlug: string;
}

let redisReachableCache: { ok: boolean; checkedAt: number } | null = null;
const bullQueues = new Map<string, Queue<BullJobPayload>>();
let sharedRedisConnection: IORedis | null = null;

// Local async worker semaphore (used when QUEUE_MODE=local or Redis is unreachable in local dev)
const localPendingQueue: string[] = [];
let localActiveCount = 0;

function drainLocalDispatcher(): void {
  const concurrency = getAppConfig().queue.workerConcurrency;
  while (localActiveCount < concurrency && localPendingQueue.length > 0) {
    const nextJobId = localPendingQueue.shift();
    if (!nextJobId) break;
    localActiveCount++;
    runProcessingJobById(nextJobId, "local-async-dispatcher")
      .catch((err) => {
        console.error(`[local-dispatcher] Job ${nextJobId} failed:`, err);
      })
      .finally(() => {
        localActiveCount = Math.max(0, localActiveCount - 1);
        drainLocalDispatcher();
      });
  }
}

async function probeRedisTcp(redisUrl: string, timeoutMs = 450): Promise<boolean> {
  try {
    const parsed = new URL(redisUrl);
    const host = parsed.hostname || "127.0.0.1";
    const port = Number(parsed.port || 6379);
    return await new Promise<boolean>((resolve) => {
      const socket = net.createConnection({ host, port });
      const done = (ok: boolean) => {
        socket.removeAllListeners();
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once("connect", () => done(true));
      socket.once("timeout", () => done(false));
      socket.once("error", () => done(false));
    });
  } catch {
    return false;
  }
}

export async function isBullMqActive(): Promise<boolean> {
  const cfg = getAppConfig();
  if (cfg.queue.mode === "local" || !cfg.queue.redisUrl) {
    return false;
  }
  if (cfg.queue.mode === "bullmq") {
    return true;
  }
  const now = Date.now();
  if (redisReachableCache && now - redisReachableCache.checkedAt < 15_000) {
    return redisReachableCache.ok;
  }
  const ok = await probeRedisTcp(cfg.queue.redisUrl);
  redisReachableCache = { ok, checkedAt: now };
  return ok;
}

export function createBullRedisConnection(): IORedis {
  const cfg = getAppConfig();
  if (!cfg.queue.redisUrl) {
    throw new Error("REDIS_URL is required to create a BullMQ Redis connection.");
  }
  return new IORedis(cfg.queue.redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

function getOrCreateBullQueue(queueName: string): Queue<BullJobPayload> {
  const existing = bullQueues.get(queueName);
  if (existing) return existing;
  if (!sharedRedisConnection) {
    sharedRedisConnection = createBullRedisConnection();
  }
  const q = new Queue<BullJobPayload>(queueName, {
    connection: sharedRedisConnection as never,
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  bullQueues.set(queueName, q);
  return q;
}

export async function enqueueProcessingJob(params: {
  jobId: string;
  toolSlug: string;
  queueName?: QueueName | string;
  isRetry?: boolean;
}): Promise<{ mode: "bullmq" | "local-dispatcher"; queueJobId: string }> {
  const queueName = params.queueName || QUEUE_NAMES.DOCUMENT;
  const useBull = await isBullMqActive();

  if (useBull) {
    const queue = getOrCreateBullQueue(queueName);
    const existing = await queue.getJob(params.jobId);
    if (existing) {
      await existing.remove().catch(() => undefined);
    }
    const bullJobId = params.isRetry
      ? `${params.jobId}:retry:${Date.now()}`
      : params.jobId;
    const bullJob = await queue.add(
      params.toolSlug,
      { jobId: params.jobId, toolSlug: params.toolSlug },
      { jobId: bullJobId },
    );
    const queueJobId = String(bullJob.id ?? params.jobId);
    await prisma.processingJob.update({
      where: { id: params.jobId },
      data: {
        status: "QUEUED",
        queueJobId,
        stage: `Queued in BullMQ (${queueName})`,
      },
    });
    return { mode: "bullmq", queueJobId };
  }

  await prisma.processingJob.update({
    where: { id: params.jobId },
    data: {
      status: "QUEUED",
      queueJobId: `local:${params.jobId}`,
      stage: "Queued in local async worker",
    },
  });

  localPendingQueue.push(params.jobId);
  queueMicrotask(drainLocalDispatcher);
  return { mode: "local-dispatcher", queueJobId: `local:${params.jobId}` };
}

export async function cancelQueuedOrRunningJob(jobId: string): Promise<boolean> {
  const job = await prisma.processingJob.findUnique({ where: { id: jobId } });
  if (!job) return false;
  if (job.status === "COMPLETED" || job.status === "CANCELLED" || job.status === "EXPIRED") {
    return false;
  }

  // Remove from local pending list or abort active local job
  const pendingIdx = localPendingQueue.indexOf(jobId);
  if (pendingIdx >= 0) {
    localPendingQueue.splice(pendingIdx, 1);
  }
  triggerLocalJobAbort(jobId);

  // Remove from BullMQ queue if waiting
  if (await isBullMqActive()) {
    try {
      const q = getOrCreateBullQueue(job.queueName);
      const bullJob = await q.getJob(job.queueJobId ?? jobId);
      if (bullJob) {
        const state = await bullJob.getState();
        if (state === "waiting" || state === "delayed") {
          await bullJob.remove();
        }
      }
    } catch {
      // Best-effort removal
    }
  }

  await prisma.processingJob.update({
    where: { id: jobId },
    data: {
      status: "CANCELLED",
      stage: "Cancelled",
      cancelledAt: new Date(),
    },
  });

  return true;
}

export async function getQueueHealthSnapshot(): Promise<{
  mode: "bullmq" | "local-dispatcher";
  redisConnected: boolean;
  localActiveCount: number;
  localPendingCount: number;
}> {
  const bullActive = await isBullMqActive();
  return {
    mode: bullActive ? "bullmq" : "local-dispatcher",
    redisConnected: bullActive,
    localActiveCount,
    localPendingCount: localPendingQueue.length,
  };
}
