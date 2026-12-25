"""Thread-safe lazy router registration for heavy CAD/CAM/CAE API routers.

Defers importing OpenCASCADE (OCP) and SciPy until the first request hits a matching endpoint,
keeping server startup and /api/health fast. Set AXCAD_LAZY_ROUTERS=0 to disable.
"""

from __future__ import annotations

import importlib
import os
import re
import threading
from typing import Any

from fastapi import FastAPI
from starlette.types import ASGIApp, Receive, Scope, Send

LAZY_SPECS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "backend.api.routes_assembly",
        re.compile(
            r"^/api/(components|mates|assembly)(/|$)|^/api/documents/[^/]+/(assembly|components|mates|interference)(/|$)"
        ),
    ),
    (
        "backend.api.routes_cam",
        re.compile(r"^/api/cam(/|$)|^/api/documents/[^/]+/cam(/|$)"),
    ),
    (
        "backend.api.routes_cae",
        re.compile(r"^/api/cae(/|$)|^/api/documents/[^/]+/cae(/|$)"),
    ),
    (
        "backend.api.routes_model",
        re.compile(
            r"^/api/(sketches|features|materials|reverse)(/|$)"
            r"|^/api/documents/[^/]+/(features|model|imports|mesh-fits|drawing)(/|$)"
        ),
    ),
    (
        "backend.api.routes_photo3d",
        re.compile(r"^/api/photo3d(/|$)|^/api/documents/[^/]+/photo3d(/|$)"),
    ),
    (
        "backend.api.routes_underlay",
        re.compile(r"^/api/underlays(/|$)|^/api/projects/[^/]+/underlays(/|$)"),
    ),
    (
        "backend.api.routes_constraint2d",
        re.compile(r"^/api/constraint2d(/|$)"),
    ),
    (
        "backend.api.routes_construction_sim",
        re.compile(
            r"^/api/(construction-sim|construction-plans)(/|$)"
            r"|^/api/projects/[^/]+/construction-plans(/|$)"
        ),
    ),
)


class LazyRouterMiddleware:
    """Pure ASGI middleware that imports matching routers on first request."""

    def __init__(self, app: ASGIApp, fastapi_app: FastAPI) -> None:
        self.app = app
        self.fastapi_app = fastapi_app
        self._lock = threading.Lock()
        self._loaded: set[str] = set()
        self._all_loaded = False

    def _load(self, module_name: str) -> None:
        if module_name in self._loaded:
            return
        with self._lock:
            if module_name in self._loaded:
                return
            mod = importlib.import_module(module_name)
            self.fastapi_app.include_router(mod.router)
            self._loaded.add(module_name)
            if len(self._loaded) == len(LAZY_SPECS):
                self._all_loaded = True

    def load_all(self) -> None:
        if self._all_loaded:
            return
        for module_name, _ in LAZY_SPECS:
            self._load(module_name)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self._all_loaded and scope["type"] == "http":
            path = scope.get("path", "")
            for module_name, pattern in LAZY_SPECS:
                if module_name not in self._loaded and pattern.match(path):
                    self._load(module_name)
                    break
        await self.app(scope, receive, send)


def install_lazy_routers(app: FastAPI) -> None:
    """Register heavy routers lazily (or eagerly when AXCAD_LAZY_ROUTERS=0)."""
    if os.environ.get("AXCAD_LAZY_ROUTERS", "1").strip() == "0":
        for module_name, _ in LAZY_SPECS:
            app.include_router(importlib.import_module(module_name).router)
        return

    holder: dict[str, LazyRouterMiddleware] = {}

    def _factory(asgi_app: ASGIApp) -> LazyRouterMiddleware:
        mw = LazyRouterMiddleware(asgi_app, app)
        holder["mw"] = mw
        return mw

    app.add_middleware(_factory)  # type: ignore[arg-type]

    orig_openapi = app.openapi

    def _lazy_openapi() -> dict[str, Any]:
        mw = holder.get("mw")
        if mw is not None:
            mw.load_all()
        else:
            for module_name, _ in LAZY_SPECS:
                app.include_router(importlib.import_module(module_name).router)
        return orig_openapi()

    app.openapi = _lazy_openapi  # type: ignore[method-assign]
