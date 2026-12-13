import { NextResponse, type NextRequest } from "next/server";
import { getToolBySlug } from "@ekasaar/shared";
import { prisma } from "@ekasaar/database";
import { enqueueProcessingJob } from "@ekasaar/processing";
import { ValidationError } from "@ekasaar/validation";
import {
  apiErrorResponse,
  assertActorOwnsJob,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { AuthorizationError, isAdminRole } from "@/lib/authorization/rbac";
import { currentUtcDateKey, getActiveGuestPolicy, getTodayGuestUsage } from "@/lib/guest/session";

const MAX_USER_CONCURRENT_JOBS = 10;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const job = await prisma.processingJob.findUnique({ where: { id } });
    if (!job) {
      return NextResponse.json(
        { ok: false, error: { code: "NOT_FOUND", message: "Job not found." } },
        { status: 404 },
      );
    }
    assertActorOwnsJob(actor, job);
    if (!actor) {
      throw new AuthorizationError("Job access denied.", 403, "FORBIDDEN");
    }

    if (job.status !== "FAILED" && job.status !== "CANCELLED") {
      throw new ValidationError(
        "Only FAILED or CANCELLED jobs can be retried.",
        "INVALID_JOB_STATE",
        400,
      );
    }

    const staticTool = getToolBySlug(job.toolSlug);
    if (!staticTool) {
      throw new ValidationError(`Tool "${job.toolSlug}" does not exist.`, "UNKNOWN_TOOL", 404);
    }

    const dbTool = await prisma.tool.findUnique({ where: { slug: job.toolSlug } });
    const isEnabled = dbTool ? dbTool.isEnabled : true;
    if (!isEnabled) {
      throw new ValidationError(
        `Tool "${staticTool.name}" is currently disabled by an administrator.`,
        "TOOL_DISABLED",
        403,
      );
    }

    const accessLevel = dbTool ? dbTool.accessLevel : staticTool.accessLevel;
    const guestEnabled = dbTool ? dbTool.guestEnabled : staticTool.guestEnabled;
    if (accessLevel === "ADMIN_ONLY") {
      if (actor.type !== "user" || !isAdminRole(actor.profile.applicationRole)) {
        throw new AuthorizationError("This tool is restricted to administrators.", 403, "FORBIDDEN");
      }
    } else if (accessLevel === "AUTHENTICATED" || !guestEnabled) {
      if (actor.type !== "user") {
        throw new AuthorizationError(
          `"${staticTool.name}" requires signing in with your AngkorGate account.`,
          401,
          "UNAUTHORIZED",
        );
      }
    }

    if (actor.type === "guest") {
      const guestPolicy = await getActiveGuestPolicy();
      if (!guestPolicy.enabled) {
        throw new AuthorizationError(
          "Guest processing is currently disabled. Please sign in with AngkorGate.",
          401,
          "UNAUTHORIZED",
        );
      }

      const activeGuestJobs = await prisma.processingJob.count({
        where: {
          guestSessionId: actor.guestSession.id,
          status: { in: ["PENDING", "QUEUED", "PROCESSING"] },
        },
      });
      if (activeGuestJobs >= guestPolicy.maxConcurrentJobs) {
        throw new ValidationError(
          `Maximum concurrent guest jobs (${guestPolicy.maxConcurrentJobs}) reached. Wait for active jobs to complete or sign in.`,
          "GUEST_CONCURRENCY_EXCEEDED",
          429,
        );
      }

      const todayUsage = await getTodayGuestUsage(actor.guestSession.id);
      if (todayUsage.jobsCount >= guestPolicy.dailyJobQuota) {
        throw new ValidationError(
          `Daily guest processing quota (${guestPolicy.dailyJobQuota} jobs) reached. Sign in with AngkorGate for higher limits.`,
          "GUEST_DAILY_QUOTA_EXCEEDED",
          429,
        );
      }
    } else {
      const activeUserJobs = await prisma.processingJob.count({
        where: {
          ownerUserId: actor.profile.id,
          status: { in: ["PENDING", "QUEUED", "PROCESSING"] },
        },
      });
      if (activeUserJobs >= MAX_USER_CONCURRENT_JOBS) {
        throw new ValidationError(
          `Maximum concurrent jobs (${MAX_USER_CONCURRENT_JOBS}) reached. Wait for active jobs to complete.`,
          "USER_CONCURRENCY_EXCEEDED",
          429,
        );
      }

      const startOfDay = new Date(`${currentUtcDateKey()}T00:00:00.000Z`);
      const [todayUserJobs, todayAttemptsAgg] = await Promise.all([
        prisma.processingJob.count({
          where: {
            ownerUserId: actor.profile.id,
            createdAt: { gte: startOfDay },
          },
        }),
        prisma.processingJob.aggregate({
          where: {
            ownerUserId: actor.profile.id,
            updatedAt: { gte: startOfDay },
          },
          _sum: { attempts: true },
        }),
      ]);
      const todayAttempts = Number(todayAttemptsAgg._sum.attempts ?? 0);
      if (Math.max(todayUserJobs, todayAttempts) >= actor.profile.dailyJobQuota) {
        throw new ValidationError(
          `Daily processing quota (${actor.profile.dailyJobQuota} jobs) reached.`,
          "USER_DAILY_QUOTA_EXCEEDED",
          429,
        );
      }
    }

    await prisma.processingJob.update({
      where: { id: job.id },
      data: {
        status: "PENDING",
        progress: 0,
        stage: "Retrying",
        errorCode: null,
        errorMessage: null,
        completedAt: null,
        cancelledAt: null,
      },
    });

    if (actor.type === "guest") {
      const dateKey = currentUtcDateKey();
      await prisma.guestUsage.upsert({
        where: {
          guestSessionId_dateKey: {
            guestSessionId: actor.guestSession.id,
            dateKey,
          },
        },
        update: { jobsCount: { increment: 1 } },
        create: {
          guestSessionId: actor.guestSession.id,
          dateKey,
          jobsCount: 1,
        },
      });
    }

    const dispatched = await enqueueProcessingJob({
      jobId: job.id,
      toolSlug: job.toolSlug,
      queueName: job.queueName,
      isRetry: true,
    });

    return NextResponse.json({
      ok: true,
      data: {
        jobId: job.id,
        status: "QUEUED",
        queueMode: dispatched.mode,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
