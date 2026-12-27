"""CAE E1~E3 Linear Static FEA tests: cantilever beam, simply-supported plate, underconstraint, mesh limits, and PDF report (CAE-T01 ~ CAE-T05)."""

from __future__ import annotations

import io

import numpy as np
import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt
from pypdf import PdfReader

from core.cae.fea import solve_linear_static
from core.cae.mesh import CaeError, generate_tet4_mesh


def test_cae_t01_cantilever_beam_deflection_and_bending_stress() -> None:
    """CAE-T01: Steel cantilever beam (E=210 GPa, L=200, b=20, h=10, F=100 N) matches PL^3/(3EI) within ±2% and Mc/I within ±5%."""
    e_mpa = 210_000.0
    nu = 0.3
    sy_mpa = 250.0
    lx, ly, lz = 200.0, 20.0, 10.0
    force_n = -100.0

    shape = BRepPrimAPI_MakeBox(gp_Pnt(0.0, 0.0, 0.0), lx, ly, lz).Shape()
    mesh = generate_tet4_mesh(shape, mesh_size_mm=5.0)
    assert mesh.node_count > 100
    assert mesh.element_count > 300

    res = solve_linear_static(
        mesh,
        youngs_modulus_mpa=e_mpa,
        poissons_ratio=nu,
        yield_strength_mpa=sy_mpa,
        restraints=[{"axis": "x", "value": 0.0}],
        loads=[
            {
                "type": "FORCE",
                "face_ref": {"axis": "x", "value": lx},
                "vector_n": [0.0, 0.0, force_n],
            }
        ],
    )

    # Analytical Euler-Bernoulli values:
    # I = b * h^3 / 12 = 20 * 10^3 / 12 = 1666.6667 mm^4
    # w_max = F * L^3 / (3 * E * I) = 100 * 200^3 / (3 * 210000 * 1666.6667) = 0.76190476 mm
    # sigma_max = M * c / I = (100 * 200) * 5 / 1666.6667 = 60.0 MPa
    i_yy = (ly * (lz**3)) / 12.0
    expected_disp = (abs(force_n) * (lx**3)) / (3.0 * e_mpa * i_yy)
    expected_stress = (abs(force_n) * lx * (0.5 * lz)) / i_yy

    assert res.max_disp_mm == pytest.approx(expected_disp, rel=0.02)
    assert res.max_von_mises_mpa == pytest.approx(expected_stress, rel=0.05)
    assert res.min_safety_factor == pytest.approx(sy_mpa / res.max_von_mises_mpa, rel=1e-4)


def test_cae_t02_simply_supported_plate_uniform_pressure() -> None:
    """CAE-T02: Simply supported square plate (a=b=100, t=4, E=210 GPa, v=0.3, q=0.5 MPa) matches Navier analytical center deflection within ±3%."""
    e_mpa = 210_000.0
    nu = 0.3
    sy_mpa = 250.0
    a, b, t = 100.0, 100.0, 4.0
    q_mpa = 0.5

    mesh = generate_tet4_mesh(box_dims=(a, b, t), mesh_size_mm=5.0)
    res = solve_linear_static(
        mesh,
        youngs_modulus_mpa=e_mpa,
        poissons_ratio=nu,
        yield_strength_mpa=sy_mpa,
        restraints=[{"rim": True, "z": 0.0}],
        loads=[
            {
                "type": "PRESSURE",
                "face_ref": {"axis": "z", "value": t},
                "magnitude_mpa": q_mpa,
            }
        ],
    )

    # Navier analytical solution for simply-supported square plate under uniform load q:
    # w_max = 0.00406235 * q * a^4 / D, where D = E * t^3 / (12 * (1 - v^2))
    d_flex = (e_mpa * (t**3)) / (12.0 * (1.0 - nu * nu))
    expected_w_center = 0.00406235 * q_mpa * (a**4) / d_flex
    assert res.max_disp_mm == pytest.approx(expected_w_center, rel=0.03)
    assert res.min_safety_factor == pytest.approx(sy_mpa / res.max_von_mises_mpa, rel=1e-4)


def test_cae_t03_underconstrained_no_restraint_or_collinear_restraint() -> None:
    """CAE-T03: Missing restraints or collinear edge restraints raise CaeError('CAE_UNDERCONSTRAINED')."""
    mesh = generate_tet4_mesh(box_dims=(40.0, 20.0, 10.0), mesh_size_mm=10.0)
    load = [
        {"type": "FORCE", "face_ref": {"axis": "x", "value": 40.0}, "vector_n": [0.0, 0.0, -50.0]}
    ]

    # 1. Empty restraints
    with pytest.raises(CaeError) as exc1:
        solve_linear_static(
            mesh,
            youngs_modulus_mpa=210_000.0,
            poissons_ratio=0.3,
            yield_strength_mpa=250.0,
            restraints=[],
            loads=load,
        )
    assert exc1.value.code == "CAE_UNDERCONSTRAINED"

    # 2. Collinear restraint (only nodes along the line x=0, y=0)
    collinear_nodes = (np.abs(mesh.nodes[:, 0]) < 1e-3) & (np.abs(mesh.nodes[:, 1]) < 1e-3)
    # Use a narrow tol around midpoint of edge (0, 0, z) — wait, let's test _check_restraints_not_underconstrained via 2 points or collinear line
    from core.cae.fea import _check_restraints_not_underconstrained

    col_ids = np.nonzero(collinear_nodes)[0]
    assert col_ids.size >= 2
    with pytest.raises(CaeError) as exc2:
        _check_restraints_not_underconstrained(mesh.nodes, col_ids)
    assert exc2.value.code == "CAE_UNDERCONSTRAINED"


def test_cae_t04_max_nodes_exceeded_rejected_without_oom() -> None:
    """CAE-T04: Requesting an ultra-fine mesh exceeding MAX_NODES (100,000) raises CAE_MESH_LIMIT_EXCEEDED immediately."""
    with pytest.raises(CaeError) as exc:
        generate_tet4_mesh(box_dims=(500.0, 500.0, 500.0), mesh_size_mm=1.0)
    assert exc.value.code == "CAE_MESH_LIMIT_EXCEEDED"


def test_cae_api_and_pdf_report_disclaimer(client, world) -> None:
    """CAE API end-to-end: create study, solve cantilever beam, fetch result & PDF report with mandatory disclaimer."""
    h = world.h["designer"]
    doc_id = world.doc

    st_res = client.post(
        f"/api/documents/{doc_id}/cae/studies",
        headers=h,
        json={
            "material_code": "SS400",
            "youngs_modulus_mpa": 210_000.0,
            "poissons_ratio": 0.3,
            "yield_strength_mpa": 250.0,
            "mesh_size_mm": 5.0,
            "restraints": [{"axis": "x", "value": 0.0}],
            "loads": [
                {
                    "type": "FORCE",
                    "face_ref": {"axis": "x", "value": 200.0},
                    "vector_n": [0.0, 0.0, -100.0],
                }
            ],
        },
    )
    assert st_res.status_code == 201
    study_id = st_res.json()["data"]["study_id"]

    solve_res = client.post(
        f"/api/cae/studies/{study_id}/solve",
        headers=h,
        json={"box_dims": [200.0, 20.0, 10.0]},
    )
    assert solve_res.status_code == 200
    data = solve_res.json()["data"]
    assert data["status"] == "SOLVED"
    assert data["max_disp_mm"] == pytest.approx(0.761905, rel=0.02)
    assert data["max_von_mises_mpa"] == pytest.approx(60.0, rel=0.05)

    res_json = client.get(f"/api/cae/studies/{study_id}/result", headers=h)
    assert res_json.status_code == 200
    assert len(res_json.json()["data"]["von_mises_mpa"]) == data["node_count"]

    pdf_res = client.get(f"/api/cae/studies/{study_id}/report?format=pdf", headers=h)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    reader = PdfReader(io.BytesIO(pdf_res.content))
    assert len(reader.pages) == 1
    meta_title = str(reader.metadata.title or "") if reader.metadata else ""
    page_text = reader.pages[0].extract_text() or ""
    assert "선형 정적 근사 해석 참고용" in (page_text + meta_title)


@pytest.mark.parametrize(
    ("kind", "extra", "key"),
    [
        ("MODAL", {"mode_count": 3}, "frequencies_hz"),
        ("BUCKLING", {"mode_count": 2}, "buckling_factors"),
        (
            "THERMAL_STRUCTURAL",
            {
                "thermal_bcs": [
                    {
                        "type": "FIXED_TEMP",
                        "face_ref": {"axis": "x", "value": 200.0},
                        "temperature_c": 80.0,
                    }
                ]
            },
            "max_temp_c",
        ),
        (
            "TRANSIENT_THERMAL",
            {
                "time_steps": 3,
                "time_end_s": 30.0,
                "thermal_bcs": [
                    {
                        "type": "FIXED_TEMP",
                        "face_ref": {"axis": "x", "value": 200.0},
                        "temperature_c": 80.0,
                    }
                ],
            },
            "time_steps",
        ),
        ("NONLINEAR_STATIC", {}, "converged"),
        ("CONTACT", {"contact_pairs": [{"contact_type": "BONDED"}]}, "converged"),
        ("STATIC", {"element_order": 2}, None),
    ],
)
def test_cae_every_kind_solves_in_the_kernel_worker(client, world, kind, extra, key) -> None:
    """12/28: the solve moved out of the API process (core/cae/study.py); each analysis kind
    still comes back SOLVED with its summary."""
    h = world.h["designer"]
    st = client.post(
        f"/api/documents/{world.doc}/cae/studies",
        headers=h,
        json={
            "analysis_type": kind,
            "mesh_size_mm": 10.0,
            "restraints": [{"axis": "x", "value": 0.0}],
            "loads": [
                {
                    "type": "FORCE",
                    "face_ref": {"axis": "x", "value": 200.0},
                    "vector_n": [0.0, 0.0, -100.0],
                }
            ],
            **extra,
        },
    )
    assert st.status_code == 201, st.text
    r = client.post(
        f"/api/cae/studies/{st.json()['data']['study_id']}/solve",
        headers=h,
        json={"box_dims": [200.0, 20.0, 10.0]},
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["status"] == "SOLVED" and data["node_count"] > 0
    if key:
        assert key in data["summary_metrics"]
    else:
        assert data["max_disp_mm"] > 0


def test_cae_mesh_error_from_the_worker_marks_the_study(client, world) -> None:
    h = world.h["designer"]
    st = client.post(
        f"/api/documents/{world.doc}/cae/studies",
        headers=h,
        json={"mesh_size_mm": 1.0, "restraints": [{"axis": "x", "value": 0.0}]},
    )
    sid = st.json()["data"]["study_id"]
    r = client.post(
        f"/api/cae/studies/{sid}/solve", headers=h, json={"box_dims": [500.0, 500.0, 500.0]}
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "CAE_MESH_LIMIT_EXCEEDED"
    got = client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]
    assert got["status"] == "ERROR"


def _thin_case():
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

    from core.geometry.dressup import fillet, shell

    return shell(fillet(BRepPrimAPI_MakeBox(120, 80, 30).Shape(), 8.0, "VERTICAL"), 2.0, "TOP")


def test_thin_wall_mesh_is_refined_until_it_holds_the_wall() -> None:
    """12/28 Playbook-03 E-2: a 2 mm-walled case at the default 12 mm kept 12 loose tets and
    solved to 0 Hz; the grid is now retried finer until one face-joined piece holds the body."""
    from core.cae.mesh import _face_pieces

    mesh = generate_tet4_mesh(_thin_case(), 12.0)
    assert mesh.size_mm is not None and mesh.size_mm < 12.0
    assert int(_face_pieces(mesh.elements).max()) == 0
    mesh = generate_tet4_mesh(_thin_case(), 4.0)  # had 8 pieces (a few tets on an edge): 0 Hz
    assert mesh.size_mm == 4.0
    assert int(_face_pieces(mesh.elements).max()) == 0


def test_thin_wall_mesh_is_refused_when_refining_is_not_enough(monkeypatch) -> None:
    import core.cae.mesh as cae_mesh

    monkeypatch.setattr(cae_mesh, "REFINE_TRIES", 1)
    with pytest.raises(CaeError) as exc:
        generate_tet4_mesh(_thin_case(), 12.0)
    assert exc.value.code == "CAE_MESH_TOO_COARSE"
    assert "12 mm부터 9 mm까지" in exc.value.message


def test_refined_mesh_size_is_reported(client, world, monkeypatch) -> None:
    from core.cae import study

    real = study.generate_tet4_mesh

    def finer(shape, size, *, box_dims=None):
        m = real(shape, size, box_dims=box_dims)
        m.size_mm = size * 0.75
        return m

    monkeypatch.setattr(study, "generate_tet4_mesh", finer)
    monkeypatch.setattr("backend.api.routes_cae.run_kernel", lambda job, spec, timeout_s: job(spec))
    h = world.h["designer"]
    sid = client.post(
        f"/api/documents/{world.doc}/cae/studies",
        headers=h,
        json={
            "mesh_size_mm": 10.0,
            "restraints": [{"axis": "x", "value": 0.0}],
            "loads": [
                {
                    "type": "FORCE",
                    "face_ref": {"axis": "x", "value": 200.0},
                    "vector_n": [0, 0, -100.0],
                }
            ],
        },
    ).json()["data"]["study_id"]
    r = client.post(
        f"/api/cae/studies/{sid}/solve", headers=h, json={"box_dims": [200.0, 20.0, 10.0]}
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["summary_metrics"]["mesh_size_used_mm"] == 7.5


def test_cae_worker_killed_reads_as_out_of_memory(client, world, monkeypatch) -> None:
    from backend.api import routes_cae
    from core.geometry.errors import GeomError

    def killed(*_a, **_k):
        raise GeomError("GEOM_KERNEL_CRASH", "Geometry kernel crashed", 422)

    monkeypatch.setattr(routes_cae, "run_kernel", killed)
    h = world.h["designer"]
    sid = client.post(
        f"/api/documents/{world.doc}/cae/studies",
        headers=h,
        json={"restraints": [{"axis": "x", "value": 0.0}]},
    ).json()["data"]["study_id"]
    r = client.post(
        f"/api/cae/studies/{sid}/solve", headers=h, json={"box_dims": [200.0, 20.0, 10.0]}
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "CAE_OUT_OF_MEMORY"
    assert client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]["status"] == "ERROR"


def test_modal_iterative_path_matches_shift_invert(monkeypatch) -> None:
    """12/28: big modal problems use LOBPCG with an incomplete-LU preconditioner (the full LU
    did not fit a 512 MB host); it gives the shift-invert frequencies."""
    from core.cae import modal

    mesh = generate_tet4_mesh(box_dims=(200.0, 20.0, 10.0), mesh_size_mm=5.0)
    args = {"youngs_modulus_mpa": 210_000.0, "poissons_ratio": 0.3, "density_kg_m3": 7850.0}
    fixed = [{"axis": "x", "value": 0.0}]
    exact, _ = modal.solve_modal(mesh, restraints=fixed, mode_count=3, **args)
    monkeypatch.setattr(modal, "ITERATIVE_DOFS", 0)
    called = []
    real = modal.spla.lobpcg
    monkeypatch.setattr(modal.spla, "lobpcg", lambda *a, **k: called.append(1) or real(*a, **k))
    fast, _ = modal.solve_modal(mesh, restraints=fixed, mode_count=3, **args)
    assert called
    assert fast.frequencies_hz == pytest.approx(exact.frequencies_hz, rel=1e-3)


def test_modal_iterative_path_keeps_the_thin_case_lowest_mode(monkeypatch) -> None:
    """12/28 운영: on the 2 mm-walled case the old ILU (drop 1e-3) let LOBPCG run to its cap and
    come back without the lowest mode (1126 Hz first, not 1050 Hz), past the trial host's time.
    The iterative path must give shift-invert's modes, without falling back to the full LU."""
    from core.cae import modal

    mesh = generate_tet4_mesh(_thin_case(), 12.0)
    args = {"youngs_modulus_mpa": 2400.0, "poissons_ratio": 0.37, "density_kg_m3": 1200.0}
    fixed = [{"axis": "z", "value": 0.0}]
    fast, _ = modal.solve_modal(mesh, restraints=fixed, mode_count=3, **args)
    monkeypatch.setattr(modal, "ITERATIVE_DOFS", 10**9)  # shift-invert only
    exact, _ = modal.solve_modal(mesh, restraints=fixed, mode_count=3, **args)
    assert fast.frequencies_hz == pytest.approx(exact.frequencies_hz, rel=1e-4)


def test_modal_iterative_path_does_not_fall_back_on_the_thin_case(monkeypatch) -> None:
    from core.cae import modal

    mesh = generate_tet4_mesh(_thin_case(), 12.0)

    def no_lu(*_a, **_k):
        raise AssertionError("fell back to the full LU (too much memory for the host)")

    monkeypatch.setattr(modal.spla, "splu", no_lu)
    res, _ = modal.solve_modal(
        mesh,
        youngs_modulus_mpa=2400.0,
        poissons_ratio=0.37,
        density_kg_m3=1200.0,
        restraints=[{"axis": "z", "value": 0.0}],
        mode_count=3,
    )
    assert len(res.frequencies_hz) == 3


def _cantilever_study(client, world) -> int:
    return client.post(
        f"/api/documents/{world.doc}/cae/studies",
        headers=world.h["designer"],
        json={
            "mesh_size_mm": 10.0,
            "restraints": [{"axis": "x", "value": 0.0}],
            "loads": [
                {
                    "type": "FORCE",
                    "face_ref": {"axis": "x", "value": 200.0},
                    "vector_n": [0, 0, -100.0],
                }
            ],
        },
    ).json()["data"]["study_id"]


def _wait_done(client, h, sid: int) -> dict:
    import time

    for _ in range(300):
        got = client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]
        if got["status"] != "RUNNING":
            return got
        time.sleep(0.1)
    raise AssertionError("study still RUNNING")


def test_background_solve_answers_at_once_and_finishes(client, world, monkeypatch) -> None:
    """12/28 production: requests past about two minutes are cut, and a modal study on the free
    host takes longer, so the page asks for background=true and polls the study."""
    import threading

    from backend.api import routes_cae

    gate = threading.Event()

    def slow(job, spec, timeout_s):
        assert gate.wait(10)
        return job(spec)

    monkeypatch.setattr(routes_cae, "run_kernel", slow)
    h = world.h["designer"]
    sid = _cantilever_study(client, world)
    r = client.post(
        f"/api/cae/studies/{sid}/solve",
        headers=h,
        json={"box_dims": [200.0, 20.0, 10.0], "background": True},
    )
    assert r.status_code == 202, r.text
    assert r.json()["data"]["status"] == "RUNNING"
    assert client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]["status"] == "RUNNING"
    gate.set()
    done = _wait_done(client, h, sid)
    assert done["status"] == "SOLVED"
    assert done["max_disp_mm"] > 0
    assert client.get(f"/api/cae/studies/{sid}/result", headers=h).status_code == 200


def test_background_solve_keeps_the_reason_it_stopped(client, world, monkeypatch) -> None:
    from backend.api import routes_cae
    from core.geometry.errors import GeomError

    def late(*_a, **_k):
        raise GeomError("GEOM_KERNEL_TIMEOUT", "Geometry kernel timed out", 422)

    monkeypatch.setattr(routes_cae, "run_kernel", late)
    h = world.h["designer"]
    sid = _cantilever_study(client, world)
    r = client.post(
        f"/api/cae/studies/{sid}/solve",
        headers=h,
        json={"box_dims": [200.0, 20.0, 10.0], "background": True},
    )
    assert r.status_code == 202
    done = _wait_done(client, h, sid)
    assert done["status"] == "ERROR"
    assert done["error_code"] == "CAE_TIMEOUT"
    assert "10분" in done["summary_metrics"]["error_message"]


def test_study_whose_solving_thread_is_gone_reads_as_unsolved(client, world) -> None:
    """After a restart nothing finishes a background solve: it must not read RUNNING forever."""
    from backend.api import routes_cae

    h = world.h["designer"]
    sid = _cantilever_study(client, world)
    routes_cae._RUNNING.add(sid)
    try:
        assert (
            client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]["status"] == "RUNNING"
        )
    finally:
        routes_cae._RUNNING.discard(sid)
    assert client.get(f"/api/cae/studies/{sid}", headers=h).json()["data"]["status"] == "PENDING"
