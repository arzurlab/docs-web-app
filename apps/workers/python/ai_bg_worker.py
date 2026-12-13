#!/usr/bin/env python3
"""
EKASAAR — Dedicated Python AI Background Removal Worker Helper
Uses real neural segmentation (`rembg` with BiRefNet / ISNet / U2Net ONNX models).
Never simulates or fakes segmentation if `rembg` / `onnxruntime` is unavailable.

Supports:
  - `--check`                              Verify rembg/onnxruntime availability
  - `<spec.json> <result.json>`            One-shot segmentation (backwards-compatible)
  - `--serve [--idle-timeout SEC] [--max-threads N]`
                                           Persistent JSON-lines stdin/stdout worker that
                                           keeps the ONNX session warm in memory and exits
                                           automatically after idle timeout to free RAM.
"""

import gc
import json
import os
import queue
import sys
import threading
from typing import Any, Optional

THREAD_ENV_VARS = (
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
)

_CACHED_SESSION_KEY: Optional[tuple[str, int]] = None
_CACHED_SESSION: Any = None


def default_laptop_safe_threads() -> int:
    cpus = os.cpu_count() or 4
    return max(1, min(4, cpus // 2))


def resolve_max_threads(explicit: Any = None, fallback: Optional[int] = None) -> int:
    for candidate in (
        explicit,
        fallback,
        os.environ.get("AI_MAX_THREADS"),
        os.environ.get("OMP_NUM_THREADS"),
    ):
        if candidate is None or candidate == "":
            continue
        try:
            parsed = int(candidate)
            if parsed > 0:
                return parsed
        except (TypeError, ValueError):
            continue
    return default_laptop_safe_threads()


def configure_thread_env(max_threads: int) -> None:
    value = str(max(1, int(max_threads)))
    for key in THREAD_ENV_VARS:
        os.environ[key] = value
    os.environ["AI_MAX_THREADS"] = value


def lower_process_priority() -> None:
    """Lower OS scheduling priority so desktop apps stay responsive during CPU inference."""
    try:
        if sys.platform == "win32":
            import ctypes

            BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
            handle = ctypes.windll.kernel32.GetCurrentProcess()
            ctypes.windll.kernel32.SetPriorityClass(handle, BELOW_NORMAL_PRIORITY_CLASS)
        elif hasattr(os, "nice"):
            os.nice(10)
    except Exception:
        # Never fail inference if the OS/container disallows priority changes
        pass


def build_session_options(max_threads: int) -> Any:
    import onnxruntime as ort

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = max(1, int(max_threads))
    sess_opts.inter_op_num_threads = 1
    sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return sess_opts


def get_or_create_session(model_name: str, max_threads: int) -> Any:
    global _CACHED_SESSION_KEY, _CACHED_SESSION
    key = (model_name, max_threads)
    if _CACHED_SESSION is not None and _CACHED_SESSION_KEY == key:
        return _CACHED_SESSION

    from rembg import new_session

    # Evict previous session before loading a new model/thread config to keep RAM bounded
    if _CACHED_SESSION is not None:
        _CACHED_SESSION = None
        _CACHED_SESSION_KEY = None
        gc.collect()

    sess_opts = build_session_options(max_threads)
    session = new_session(model_name, sess_opts=sess_opts)
    _CACHED_SESSION = session
    _CACHED_SESSION_KEY = key
    return session


def check_availability() -> int:
    try:
        import onnxruntime  # noqa: F401
        import rembg  # noqa: F401

        print(
            json.dumps(
                {
                    "ok": True,
                    "engine": "rembg",
                    "onnxProviders": onnxruntime.get_available_providers(),
                }
            )
        )
        return 0
    except Exception as exc:
        print(
            json.dumps(
                {
                    "ok": False,
                    "code": "AI_ENGINE_NOT_INSTALLED",
                    "error": f"Python rembg/onnxruntime is not installed: {exc}",
                }
            )
        )
        return 1


def process_spec(spec: dict[str, Any], default_max_threads: int) -> dict[str, Any]:
    try:
        from rembg import remove
    except ImportError as exc:
        return {
            "ok": False,
            "code": "AI_ENGINE_UNAVAILABLE",
            "error": (
                "Real AI segmentation engine (`rembg` + `onnxruntime`) is not installed in this Python "
                f"environment ({exc}). Start the Docker `ai-worker` container (`docker compose --profile ai up -d`), "
                'install `pip install "rembg[cpu]" onnxruntime`, or configure `BACKGROUND_REMOVAL_PROVIDER=http-inference`.'
            ),
        }

    try:
        input_path = spec.get("inputPath")
        output_path = spec.get("outputPath")
        if not input_path or not output_path:
            return {
                "ok": False,
                "code": "INVALID_SPEC",
                "error": "Both inputPath and outputPath are required.",
            }

        model_name = spec.get("modelName") or "birefnet-general-lite"
        max_threads = resolve_max_threads(spec.get("maxThreads"), default_max_threads)
        alpha_matting = bool(spec.get("alphaMatting", False))

        with open(input_path, "rb") as inp:
            input_bytes = inp.read()

        session = get_or_create_session(model_name, max_threads)
        output_bytes = remove(
            input_bytes,
            session=session,
            alpha_matting=alpha_matting,
        )

        with open(output_path, "wb") as out:
            out.write(output_bytes)

        return {
            "ok": True,
            "modelName": model_name,
            "maxThreads": max_threads,
            "pid": os.getpid(),
        }
    except Exception as exc:
        return {
            "ok": False,
            "code": "AI_INFERENCE_FAILED",
            "error": str(exc),
        }


def run_segmentation(spec_path: str, result_path: str) -> int:
    lower_process_priority()
    default_threads = resolve_max_threads()
    configure_thread_env(default_threads)

    try:
        with open(spec_path, "r", encoding="utf-8") as f:
            spec = json.load(f)
    except Exception as exc:
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump({"ok": False, "code": "INVALID_SPEC", "error": str(exc)}, f)
        return 1

    max_threads = resolve_max_threads(spec.get("maxThreads"), default_threads)
    configure_thread_env(max_threads)

    result = process_spec(spec, max_threads)
    with open(result_path, "w", encoding="utf-8") as f:
        json.dump(result, f)
    return 0 if result.get("ok") else 1


def parse_serve_args(args: list[str]) -> tuple[float, int]:
    idle_env_ms = os.environ.get("AI_WORKER_IDLE_TIMEOUT_MS")
    idle_timeout_sec = 120.0
    if idle_env_ms:
        try:
            parsed_ms = float(idle_env_ms)
            if parsed_ms > 0:
                idle_timeout_sec = parsed_ms / 1000.0
        except ValueError:
            pass

    max_threads = resolve_max_threads()

    i = 0
    while i < len(args):
        arg = args[i]
        if arg == "--idle-timeout" and i + 1 < len(args):
            try:
                parsed = float(args[i + 1])
                if parsed > 0:
                    idle_timeout_sec = parsed
            except ValueError:
                pass
            i += 2
        elif arg == "--max-threads" and i + 1 < len(args):
            max_threads = resolve_max_threads(args[i + 1], max_threads)
            i += 2
        else:
            i += 1

    return idle_timeout_sec, max_threads


def run_serve_loop(args: list[str]) -> int:
    idle_timeout_sec, default_max_threads = parse_serve_args(args)
    lower_process_priority()
    configure_thread_env(default_max_threads)

    # Reserve real stdout strictly for JSON-lines protocol; redirect any stray
    # library prints (e.g. model download progress) to stderr.
    proto_out = sys.stdout
    sys.stdout = sys.stderr

    # Pre-import onnxruntime/rembg on the main thread BEFORE spawning the stdin
    # reader thread to avoid Windows native DLL loader lock contention.
    try:
        import onnxruntime  # noqa: F401
        import rembg  # noqa: F401
    except ImportError:
        pass

    def send(payload: dict[str, Any]) -> None:
        proto_out.write(json.dumps(payload) + "\n")
        proto_out.flush()

    req_queue: "queue.Queue[Optional[str]]" = queue.Queue()

    def stdin_reader() -> None:
        try:
            while True:
                raw_line = sys.stdin.readline()
                if raw_line == "":
                    break
                req_queue.put(raw_line)
        except Exception:
            pass
        finally:
            req_queue.put(None)

    reader_thread = threading.Thread(target=stdin_reader, daemon=True)
    reader_thread.start()

    send(
        {
            "type": "ready",
            "pid": os.getpid(),
            "maxThreads": default_max_threads,
            "idleTimeoutSec": idle_timeout_sec,
        }
    )

    while True:
        try:
            raw_line = req_queue.get(timeout=idle_timeout_sec if idle_timeout_sec > 0 else None)
        except queue.Empty:
            # Idle timeout reached — exit cleanly to free RAM
            return 0

        if raw_line is None:
            # stdin closed — parent process exited
            return 0

        line = raw_line.strip()
        if not line:
            continue

        req_id = None
        try:
            msg = json.loads(line)
            if not isinstance(msg, dict):
                raise ValueError("Request payload must be a JSON object.")
            req_id = msg.get("id")
            cmd = msg.get("cmd")
            if cmd == "shutdown":
                send({"id": req_id, "ok": True, "shutdown": True})
                return 0
            if cmd == "ping":
                send({"id": req_id, "ok": True, "pid": os.getpid(), "maxThreads": default_max_threads})
                continue

            spec = msg.get("spec") if isinstance(msg.get("spec"), dict) else msg
            result = process_spec(spec, default_max_threads)
            if req_id is not None:
                result["id"] = req_id
            send(result)
        except Exception as exc:
            send(
                {
                    "id": req_id,
                    "ok": False,
                    "code": "INVALID_REQUEST",
                    "error": str(exc),
                }
            )


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--check":
        sys.exit(check_availability())
    if len(sys.argv) >= 2 and sys.argv[1] == "--serve":
        sys.exit(run_serve_loop(sys.argv[2:]))
    if len(sys.argv) < 3:
        sys.stderr.write(
            "Usage: ai_bg_worker.py <spec.json> <result.json> | --check | --serve [--idle-timeout SEC] [--max-threads N]\n"
        )
        sys.exit(2)
    sys.exit(run_segmentation(sys.argv[1], sys.argv[2]))
