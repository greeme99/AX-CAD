"""Tests for thread-safe lazy loading of heavy CAD/CAM/CAE/Photo3D API routers."""

from __future__ import annotations

import subprocess
import sys


def test_startup_skips_ocp_and_openapi_loads_all_paths() -> None:
    code = (
        "import sys; "
        "import backend.api.main as m; "
        "assert 'OCP' not in sys.modules, 'OCP must not load eagerly at startup'; "
        "assert 'scipy' not in sys.modules, 'scipy must not load eagerly at startup'; "
        "assert 'ezdxf' not in sys.modules, 'ezdxf must not load eagerly at startup'; "
        "assert 'numpy' not in sys.modules, 'numpy must not load eagerly at startup'; "
        "schema = m.app.openapi(); "
        "assert '/api/cam/tools' in schema['paths']; "
        "assert '/api/materials' in schema['paths']; "
        "assert '/api/photo3d/status' in schema['paths']; "
        "assert '/api/constraint2d/solve' in schema['paths']; "
        "assert '/api/construction-sim/templates' in schema['paths']; "
        "assert any(p.endswith('/underlays') for p in schema['paths']); "
        "assert any(p.endswith('/cae/studies') for p in schema['paths']); "
        "assert any(p.endswith('/assembly') for p in schema['paths']); "
    )
    res = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr
