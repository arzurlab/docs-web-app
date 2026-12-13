import { type ChildProcessByStdio, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { getAppConfig } from "@ekasaar/config";

export class ProcessingEngineError extends Error {
  readonly code: string;

  constructor(message: string, code = "PROCESSING_ERROR") {
    super(message);
    this.name = "ProcessingEngineError";
    this.code = code;
  }
}

export async function findPythonScriptPath(
  scriptName: "pdf_engine.py" | "ai_bg_worker.py",
): Promise<string> {
  const candidates = [
    path.resolve(process.cwd(), "apps/workers/python", scriptName),
    path.resolve(process.cwd(), "python", scriptName),
    path.resolve(process.cwd(), "../../apps/workers/python", scriptName),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return candidates[0]!;
}

export async function withIsolatedTempDir<T>(
  fn: (tempDir: string) => Promise<T>,
): Promise<T> {
  const baseTmp = path.join(os.tmpdir(), `ekasaar-job-${crypto.randomUUID()}`);
  await fs.mkdir(baseTmp, { recursive: true });
  try {
    return await fn(baseTmp);
  } finally {
    await fs.rm(baseTmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function buildAiThreadEnv(maxThreads: number): NodeJS.ProcessEnv {
  const capped = String(Math.max(1, Math.floor(maxThreads)));
  return {
    ...process.env,
    AI_MAX_THREADS: capped,
    OMP_NUM_THREADS: capped,
    OPENBLAS_NUM_THREADS: capped,
    MKL_NUM_THREADS: capped,
    NUMEXPR_NUM_THREADS: capped,
    VECLIB_MAXIMUM_THREADS: capped,
  };
}

export async function invokePythonEngine<T = Record<string, unknown>>(params: {
  scriptName: "pdf_engine.py" | "ai_bg_worker.py";
  spec: Record<string, unknown>;
  tempDir: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<T> {
  const cfg = getAppConfig();
  const scriptPath = await findPythonScriptPath(params.scriptName);
  const specPath = path.join(params.tempDir, `spec-${crypto.randomUUID()}.json`);
  const resultPath = path.join(params.tempDir, `result-${crypto.randomUUID()}.json`);

  await fs.writeFile(specPath, JSON.stringify(params.spec), "utf-8");

  const timeoutMs = params.timeoutMs ?? 120_000;
  const childEnv =
    params.scriptName === "ai_bg_worker.py" ? buildAiThreadEnv(cfg.ai.maxThreads) : process.env;

  const { exitCode, stderr } = await new Promise<{ exitCode: number | null; stderr: string }>(
    (resolve, reject) => {
      if (params.signal?.aborted) {
        reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
        return;
      }

      const child = spawn(cfg.ocr.pythonExecutable, [scriptPath, specPath, resultPath], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: childEnv,
      });

      let stderrBuf = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBuf = (stderrBuf + chunk.toString("utf-8")).slice(-2000);
      });

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new ProcessingEngineError("Processing timed out.", "JOB_TIMEOUT"));
      }, timeoutMs);

      const onAbort = () => {
        clearTimeout(timer);
        child.kill("SIGKILL");
        reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
      };
      params.signal?.addEventListener("abort", onAbort, { once: true });

      child.on("error", (err) => {
        clearTimeout(timer);
        params.signal?.removeEventListener("abort", onAbort);
        reject(
          new ProcessingEngineError(
            `Failed to start Python engine (${cfg.ocr.pythonExecutable}): ${err.message}`,
            "PYTHON_UNAVAILABLE",
          ),
        );
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        params.signal?.removeEventListener("abort", onAbort);
        resolve({ exitCode: code, stderr: stderrBuf });
      });
    },
  );

  const trimmedStderr = stderr.trim().slice(-500);
  const stderrSuffix = trimmedStderr ? ` Stderr: ${trimmedStderr}` : "";

  let rawResult: string;
  try {
    rawResult = await fs.readFile(resultPath, "utf-8");
  } catch {
    throw new ProcessingEngineError(
      `Python engine ${params.scriptName} exited (code ${exitCode ?? "unknown"}) without producing a result payload.${stderrSuffix}`,
      "ENGINE_CRASHED",
    );
  }

  let parsed: {
    ok: boolean;
    data?: T;
    code?: string;
    error?: string;
  };
  try {
    parsed = JSON.parse(rawResult) as typeof parsed;
  } catch {
    throw new ProcessingEngineError(
      `Python engine ${params.scriptName} produced invalid JSON (exit code ${exitCode ?? "unknown"}).${stderrSuffix}`,
      "ENGINE_CRASHED",
    );
  }

  if (!parsed.ok) {
    throw new ProcessingEngineError(
      parsed.error ?? `Engine execution failed (exit code ${exitCode ?? "unknown"}).${stderrSuffix}`,
      parsed.code ?? "ENGINE_ERROR",
    );
  }
  if (exitCode !== null && exitCode !== 0) {
    throw new ProcessingEngineError(
      `Python engine ${params.scriptName} exited with non-zero code ${exitCode}.${stderrSuffix}`,
      "ENGINE_CRASHED",
    );
  }
  return (parsed.data ?? (parsed as unknown as T)) as T;
}

export interface PythonAiHealthResult {
  available: boolean;
  engine: string;
  details: string;
}

const HEALTH_CHECK_TIMEOUT_MS = 5_000;
const HEALTH_CHECK_CACHE_TTL_MS = 30_000;

let cachedAiHealth: {
  key: string;
  result: PythonAiHealthResult;
  expiresAt: number;
} | null = null;
let inFlightAiHealth: {
  key: string;
  promise: Promise<PythonAiHealthResult>;
} | null = null;

export async function checkPythonAiHealth(): Promise<PythonAiHealthResult> {
  const cfg = getAppConfig();
  if (cfg.ai.provider === "http-inference") {
    const ok = Boolean(cfg.ai.inferenceUrl && cfg.ai.apiKey);
    return {
      available: ok,
      engine: "http-inference",
      details: ok
        ? `Configured remote endpoint: ${cfg.ai.inferenceUrl}`
        : "AI_INFERENCE_URL or AI_API_KEY is missing.",
    };
  }
  if (cfg.ai.provider === "disabled") {
    return {
      available: false,
      engine: "disabled",
      details: "AI background removal is disabled via configuration.",
    };
  }

  const cacheKey = `${cfg.ai.provider}|${cfg.ocr.pythonExecutable}`;
  const now = Date.now();
  if (cachedAiHealth && cachedAiHealth.key === cacheKey && cachedAiHealth.expiresAt > now) {
    return cachedAiHealth.result;
  }
  if (inFlightAiHealth && inFlightAiHealth.key === cacheKey) {
    return inFlightAiHealth.promise;
  }

  const probePromise = (async (): Promise<PythonAiHealthResult> => {
    const scriptPath = await findPythonScriptPath("ai_bg_worker.py");
    return new Promise<PythonAiHealthResult>((resolve) => {
      const child = spawn(cfg.ocr.pythonExecutable, [scriptPath, "--check"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });

      let settled = false;
      const finish = (result: PythonAiHealthResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore kill failure if already exited
        }
        finish({
          available: false,
          engine: "python-rembg",
          details: `Python AI health check timed out after ${HEALTH_CHECK_TIMEOUT_MS / 1000}s.`,
        });
      }, HEALTH_CHECK_TIMEOUT_MS);

      let stdout = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf-8");
      });
      child.on("error", (err) => {
        finish({
          available: false,
          engine: "python-rembg",
          details: err.message,
        });
      });
      child.on("close", (code) => {
        try {
          const parsed = JSON.parse(stdout.trim()) as {
            ok: boolean;
            engine?: string;
            error?: string;
            onnxProviders?: string[];
          };
          finish({
            available: Boolean(code === 0 && parsed.ok),
            engine: parsed.engine ?? "python-rembg",
            details: parsed.ok
              ? `ONNX providers: ${(parsed.onnxProviders ?? []).join(", ")}`
              : (parsed.error ?? "rembg unavailable"),
          });
        } catch {
          finish({
            available: false,
            engine: "python-rembg",
            details: stdout.trim() || "Failed to query Python AI worker.",
          });
        }
      });
    });
  })();

  inFlightAiHealth = { key: cacheKey, promise: probePromise };
  try {
    const result = await probePromise;
    cachedAiHealth = {
      key: cacheKey,
      result,
      expiresAt: Date.now() + HEALTH_CHECK_CACHE_TTL_MS,
    };
    return result;
  } finally {
    if (inFlightAiHealth?.promise === probePromise) {
      inFlightAiHealth = null;
    }
  }
}

interface WarmAiInFlight {
  id: string;
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

interface WarmAiWorkerState {
  configKey: string;
  child: ChildProcessByStdio<Writable, Readable, Readable>;
  stderrBuf: string;
  stdoutBuf: string;
  closed: boolean;
  inFlight: WarmAiInFlight | null;
}

let activeWarmAiWorker: WarmAiWorkerState | null = null;
let warmAiQueueTail: Promise<void> = Promise.resolve();
let shutdownHooksRegistered = false;

function setChildReferenced(
  child: ChildProcessByStdio<Writable, Readable, Readable>,
  referenced: boolean,
): void {
  const fn = referenced ? "ref" : "unref";
  const targets: unknown[] = [child, child.stdin, child.stdout, child.stderr];
  for (const target of targets) {
    if (target && typeof (target as { [k: string]: unknown })[fn] === "function") {
      try {
        (target as { ref: () => void; unref: () => void })[fn]();
      } catch {
        // Ignore stream ref/unref errors if already destroyed
      }
    }
  }
}

function terminateWarmAiWorker(state: WarmAiWorkerState | null, forceKill = false): void {
  if (!state) return;
  if (activeWarmAiWorker === state) {
    activeWarmAiWorker = null;
  }
  state.closed = true;
  try {
    if (!forceKill && state.child.stdin.writable && !state.child.stdin.destroyed) {
      state.child.stdin.write(`${JSON.stringify({ cmd: "shutdown" })}\n`);
      state.child.stdin.end();
    }
  } catch {
    // Ignore write errors during shutdown
  }
  try {
    if (state.child.exitCode === null && !state.child.killed) {
      state.child.kill(forceKill ? "SIGKILL" : "SIGTERM");
    }
  } catch {
    // Ignore kill failure if process already exited
  }
}

export function shutdownWarmAiWorker(): void {
  terminateWarmAiWorker(activeWarmAiWorker, false);
}

export function getWarmAiWorkerPid(): number | null {
  if (!activeWarmAiWorker || activeWarmAiWorker.closed || activeWarmAiWorker.child.exitCode !== null) {
    return null;
  }
  return activeWarmAiWorker.child.pid ?? null;
}

function ensureWarmAiShutdownHooks(): void {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;

  process.on("beforeExit", () => {
    shutdownWarmAiWorker();
  });

  process.on("exit", () => {
    terminateWarmAiWorker(activeWarmAiWorker, true);
  });

  const onSignal = (sig: NodeJS.Signals) => {
    shutdownWarmAiWorker();
    if (process.listenerCount(sig) <= 1) {
      process.removeListener(sig, onSignal);
      process.kill(process.pid, sig);
    }
  };

  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

function spawnWarmAiWorker(params: {
  pythonExecutable: string;
  scriptPath: string;
  maxThreads: number;
  idleTimeoutMs: number;
}): WarmAiWorkerState {
  ensureWarmAiShutdownHooks();

  const idleTimeoutSec = Math.max(1, Math.ceil(params.idleTimeoutMs / 1000));
  const configKey = `${params.pythonExecutable}|${params.scriptPath}|${params.maxThreads}|${idleTimeoutSec}`;

  const child = spawn(
    params.pythonExecutable,
    [
      "-u",
      params.scriptPath,
      "--serve",
      "--idle-timeout",
      String(idleTimeoutSec),
      "--max-threads",
      String(params.maxThreads),
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: buildAiThreadEnv(params.maxThreads),
    },
  );

  const state: WarmAiWorkerState = {
    configKey,
    child,
    stderrBuf: "",
    stdoutBuf: "",
    closed: false,
    inFlight: null,
  };

  const failInFlight = (err: Error) => {
    const pending = state.inFlight;
    state.inFlight = null;
    if (pending) {
      pending.reject(err);
    }
  };

  child.stderr.on("data", (chunk: Buffer) => {
    state.stderrBuf = (state.stderrBuf + chunk.toString("utf-8")).slice(-2000);
  });

  child.stdout.on("data", (chunk: Buffer) => {
    state.stdoutBuf += chunk.toString("utf-8");
    let newlineIdx = state.stdoutBuf.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = state.stdoutBuf.slice(0, newlineIdx).trim();
      state.stdoutBuf = state.stdoutBuf.slice(newlineIdx + 1);
      newlineIdx = state.stdoutBuf.indexOf("\n");

      if (!line) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (parsed.type === "ready") {
        continue;
      }

      const pending = state.inFlight;
      if (pending && (parsed.id === pending.id || parsed.id === undefined)) {
        state.inFlight = null;
        pending.resolve(parsed);
      }
    }
  });

  child.stdin.on("error", (err) => {
    state.closed = true;
    if (activeWarmAiWorker === state) {
      activeWarmAiWorker = null;
    }
    failInFlight(
      new ProcessingEngineError(
        `Failed to communicate with warm Python AI worker: ${err.message}`,
        "ENGINE_CRASHED",
      ),
    );
  });

  child.on("error", (err) => {
    state.closed = true;
    if (activeWarmAiWorker === state) {
      activeWarmAiWorker = null;
    }
    failInFlight(
      new ProcessingEngineError(
        `Failed to start Python engine (${params.pythonExecutable}): ${err.message}`,
        "PYTHON_UNAVAILABLE",
      ),
    );
  });

  child.on("close", (code) => {
    state.closed = true;
    if (activeWarmAiWorker === state) {
      activeWarmAiWorker = null;
    }
    const trimmedStderr = state.stderrBuf.trim().slice(-500);
    const stderrSuffix = trimmedStderr ? ` Stderr: ${trimmedStderr}` : "";
    failInFlight(
      new ProcessingEngineError(
        `Python AI worker exited unexpectedly (code ${code ?? "unknown"}).${stderrSuffix}`,
        "ENGINE_CRASHED",
      ),
    );
  });

  activeWarmAiWorker = state;
  return state;
}

/**
 * Invokes `ai_bg_worker.py` via a single persistent warm subprocess (`--serve` JSON-lines),
 * serialized through an internal FIFO queue (concurrency = 1) so concurrent requests never
 * contend for CPU/RAM and the ONNX model stays warm between requests until idle timeout.
 */
export async function invokeWarmAiWorker<T = Record<string, unknown>>(params: {
  spec: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<T> {
  if (params.signal?.aborted) {
    throw new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED");
  }

  const runTask = async (): Promise<T> => {
    if (params.signal?.aborted) {
      throw new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED");
    }

    const cfg = getAppConfig();
    const scriptPath = await findPythonScriptPath("ai_bg_worker.py");
    const maxThreads = cfg.ai.maxThreads;
    const idleTimeoutMs = cfg.ai.workerIdleTimeoutMs;
    const idleTimeoutSec = Math.max(1, Math.ceil(idleTimeoutMs / 1000));
    const expectedKey = `${cfg.ocr.pythonExecutable}|${scriptPath}|${maxThreads}|${idleTimeoutSec}`;

    let worker = activeWarmAiWorker;
    if (
      !worker ||
      worker.closed ||
      worker.child.exitCode !== null ||
      worker.configKey !== expectedKey
    ) {
      if (worker && worker.configKey !== expectedKey) {
        terminateWarmAiWorker(worker, false);
      }
      worker = spawnWarmAiWorker({
        pythonExecutable: cfg.ocr.pythonExecutable,
        scriptPath,
        maxThreads,
        idleTimeoutMs,
      });
    }

    const activeState = worker;
    const timeoutMs = params.timeoutMs ?? 180_000;
    const reqId = crypto.randomUUID();

    setChildReferenced(activeState.child, true);
    activeState.stderrBuf = "";

    try {
      const response = await new Promise<Record<string, unknown>>((resolve, reject) => {
        if (params.signal?.aborted) {
          reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
          return;
        }
        if (activeState.closed || activeState.child.exitCode !== null) {
          reject(
            new ProcessingEngineError("Python AI worker is not running.", "ENGINE_CRASHED"),
          );
          return;
        }

        const cleanup = () => {
          clearTimeout(timer);
          params.signal?.removeEventListener("abort", onAbort);
        };

        const timer = setTimeout(() => {
          activeState.inFlight = null;
          params.signal?.removeEventListener("abort", onAbort);
          terminateWarmAiWorker(activeState, true);
          reject(new ProcessingEngineError("Processing timed out.", "JOB_TIMEOUT"));
        }, timeoutMs);

        const onAbort = () => {
          activeState.inFlight = null;
          clearTimeout(timer);
          terminateWarmAiWorker(activeState, true);
          reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
        };
        params.signal?.addEventListener("abort", onAbort, { once: true });

        activeState.inFlight = {
          id: reqId,
          resolve: (val) => {
            cleanup();
            resolve(val);
          },
          reject: (err) => {
            cleanup();
            reject(err);
          },
        };

        const payload = JSON.stringify({
          id: reqId,
          spec: {
            ...params.spec,
            maxThreads,
          },
        });

        activeState.child.stdin.write(`${payload}\n`, (err) => {
          if (err && activeState.inFlight?.id === reqId) {
            activeState.inFlight = null;
            cleanup();
            terminateWarmAiWorker(activeState, true);
            reject(
              new ProcessingEngineError(
                `Failed to send job to Python AI worker: ${err.message}`,
                "ENGINE_CRASHED",
              ),
            );
          }
        });
      });

      if (!response.ok) {
        throw new ProcessingEngineError(
          String(response.error ?? "AI worker execution failed."),
          String(response.code ?? "ENGINE_ERROR"),
        );
      }

      return response as unknown as T;
    } finally {
      if (!activeState.closed && activeState.child.exitCode === null) {
        setChildReferenced(activeState.child, false);
      }
    }
  };

  // Serialize requests through a strict FIFO queue (concurrency = 1)
  const previous = warmAiQueueTail;
  let releaseQueue!: () => void;
  warmAiQueueTail = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });

  try {
    // Allow cancelling while waiting in queue without blocking until earlier jobs finish
    if (params.signal) {
      await new Promise<void>((resolve, reject) => {
        if (params.signal?.aborted) {
          reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
          return;
        }
        const onAbort = () => {
          reject(new ProcessingEngineError("Job was cancelled.", "JOB_CANCELLED"));
        };
        params.signal?.addEventListener("abort", onAbort, { once: true });
        previous.then(() => {
          params.signal?.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    } else {
      await previous;
    }

    return await runTask();
  } finally {
    releaseQueue();
  }
}
