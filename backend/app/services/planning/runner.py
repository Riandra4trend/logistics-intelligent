"""Run solvers outside the API's GIL.

OR-Tools' routing solver holds the Python GIL for the whole search, which would freeze request handling and
WebSockets. Matrices are computed in the calling process (cache + traffic overlay) and the search runs in a
warm `spawn` process pool. Tests (and tiny problems) can run in-process via `SOLVER_IN_PROCESS=true`.
"""
from __future__ import annotations

import logging
import multiprocessing
import threading
import time
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from concurrent.futures.process import BrokenProcessPool

from app.core.config import settings
from app.services.planning.model import Problem, Solution

log = logging.getLogger("app.planning.runner")
_pool: ProcessPoolExecutor | None = None
_pool_lock = threading.Lock()


def _warm() -> None:  # pragma: no cover - runs in child
    from ortools.constraint_solver import pywrapcp  # noqa: F401


def _get_pool() -> ProcessPoolExecutor:
    global _pool
    with _pool_lock:
        if _pool is None:
            ctx = multiprocessing.get_context("spawn")
            _pool = ProcessPoolExecutor(max_workers=max(1, settings.solver_processes), mp_context=ctx,
                                        initializer=_warm)
        return _pool


def _reset_pool() -> None:
    global _pool
    with _pool_lock:
        if _pool is not None:
            _pool.shutdown(wait=False, cancel_futures=True)
        _pool = None


def warm_up() -> None:
    """Start worker processes early so the first plan does not pay the spawn/import cost."""
    if not settings.solver_in_process:
        try:
            _get_pool().submit(_noop).result(timeout=60)
        except Exception as exc:
            log.warning("solver pool warm-up failed: %s", exc)


def _noop() -> bool:  # pragma: no cover - runs in child
    return True


def _solve_entry(kind: str, problem: Problem, precomputed: dict, time_limit_s: float) -> Solution:
    from app.services.planning.ortools_solver import OrToolsSolver, matrix_fn_from
    if kind == "pyvrp":
        from app.services.planning.pyvrp_solver import PyVrpSolver
        return PyVrpSolver(matrix_fn_from(precomputed)).solve(problem, time_limit_s)
    return OrToolsSolver(matrix_fn_from(precomputed)).solve(problem, time_limit_s)


def solve(problem: Problem, time_limit_s: float, solver: str = "ortools",
          progress: Callable[[float], None] | None = None) -> Solution:
    from app.services.planning.ortools_solver import precompute_matrices
    precomputed = precompute_matrices(problem)
    if settings.solver_in_process:
        return _solve_entry(solver, problem, precomputed, time_limit_s)
    for attempt in (1, 2):
        fut = _get_pool().submit(_solve_entry, solver, problem, precomputed, time_limit_s)
        started: float | None = None
        try:
            while True:
                try:
                    return fut.result(timeout=0.5)
                except FutureTimeout:
                    if started is None:
                        if not fut.running():
                            continue  # queued behind other solves (e.g. one per DC in a replenishment plan)
                        started = time.monotonic()
                    elapsed = time.monotonic() - started
                    if progress:
                        progress(min(0.99, elapsed / max(1.0, time_limit_s)))
                    if elapsed > time_limit_s + 180:
                        fut.cancel()
                        raise TimeoutError("solver did not finish in time")
        except BrokenProcessPool:
            log.error("solver process crashed (attempt %s); recreating pool", attempt)
            _reset_pool()
            if attempt == 2:
                raise
    raise RuntimeError("unreachable")


def shutdown() -> None:
    _reset_pool()
