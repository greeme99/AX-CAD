"""One CAE study solved in a kernel worker (core.geometry.worker): meshing, OCCT and the solvers
stay out of the API process, whose 512 MB host would not hold them next to a big mesh."""

from __future__ import annotations

from typing import Any

from core.cae.buckling import solve_buckling
from core.cae.contact import ContactBodySpec, ContactPairSpec, solve_contact_assembly
from core.cae.faces import attach_faces
from core.cae.fea import solve_linear_static
from core.cae.mesh import CaeError, generate_tet4_mesh
from core.cae.modal import solve_modal
from core.cae.nonlinear import solve_nonlinear_elastoplastic
from core.cae.tet10 import solve_tet10_static, upgrade_tet4_to_tet10
from core.cae.thermal import solve_thermal_and_stress, solve_transient_thermal


def solve_job(spec: dict[str, Any]) -> dict[str, Any]:
    """spec: "brep" (bytes or None), "box_dims" (3 floats or None) and the study's parameters.
    A CaeError comes back as {"error": {"code", "message"}}: it does not pickle on its own."""
    try:
        return _solve(spec)
    except CaeError as e:
        return {"error": {"code": e.code, "message": e.message}}


def _solve(p: dict[str, Any]) -> dict[str, Any]:
    shape = None
    if p.get("brep") is not None:
        from core.geometry.serialize import from_brep

        shape = from_brep(p["brep"])
    box = p.get("box_dims")
    box_dims = (float(box[0]), float(box[1]), float(box[2])) if box else None
    size = float(p["mesh_size_mm"])
    e_mod, nu = float(p["youngs_modulus_mpa"]), float(p["poissons_ratio"])
    yld = float(p["yield_strength_mpa"])

    mesh = generate_tet4_mesh(shape, size, box_dims=box_dims)
    # 12/23: faces picked in the 3D view become the faces themselves for node selection
    restraints = attach_faces(shape, p.get("restraints") or [], size)
    loads = attach_faces(shape, p.get("loads") or [], size)
    out: dict[str, Any] = {
        "summary": {},
        "max_disp_mm": None,
        "max_von_mises_mpa": None,
        "min_safety_factor": None,
    }
    kind = p["analysis_type"]
    if kind == "MODAL":
        m_res, t10 = solve_modal(
            mesh,
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            density_kg_m3=float(p["density_kg_m3"]),
            restraints=restraints,
            mode_count=p["mode_count"],
        )
        out["result"] = m_res.to_dict(t10)
        out["node_count"], out["element_count"] = m_res.node_count, m_res.element_count
        out["summary"] = {"frequencies_hz": out["result"]["frequencies_hz"]}
    elif kind == "BUCKLING":
        b_res, t10 = solve_buckling(
            mesh,
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            restraints=restraints,
            loads=loads,
            mode_count=p["mode_count"],
        )
        out["result"] = b_res.to_dict(t10)
        out["node_count"], out["element_count"] = b_res.node_count, b_res.element_count
        out["summary"] = {"buckling_factors": out["result"]["buckling_factors"]}
    elif kind in ("THERMAL", "THERMAL_STRUCTURAL"):
        th_res = solve_thermal_and_stress(
            mesh,
            thermal_conductivity_w_mk=float(p["thermal_conductivity_w_mk"]),
            thermal_bcs=p.get("thermal_bcs") or [],
            ambient_temp_c=float(p["ambient_temp_c"]),
            coupled_structural=(kind == "THERMAL_STRUCTURAL"),
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            yield_strength_mpa=yld,
            thermal_expansion_1_k=float(p["thermal_expansion_1_k"]),
            restraints=restraints,
        )
        out["result"] = th_res.to_dict(mesh)
        out["node_count"], out["element_count"] = th_res.node_count, th_res.element_count
        out["max_disp_mm"] = th_res.max_disp_mm
        out["max_von_mises_mpa"] = th_res.max_von_mises_mpa
        out["min_safety_factor"] = th_res.min_safety_factor
        out["summary"] = {
            "min_temp_c": round(th_res.min_temp_c, 4),
            "max_temp_c": round(th_res.max_temp_c, 4),
        }
    elif kind == "TRANSIENT_THERMAL":
        tr_res = solve_transient_thermal(
            mesh,
            thermal_conductivity_w_mk=float(p["thermal_conductivity_w_mk"]),
            density_kg_m3=float(p["density_kg_m3"]),
            specific_heat_j_kgk=float(p["specific_heat_j_kgk"]),
            ambient_temp_c=float(p["ambient_temp_c"]),
            thermal_bcs=p.get("thermal_bcs") or [],
            time_end_s=float(p["time_end_s"]),
            time_steps=p["time_steps"],
        )
        out["result"] = tr_res.to_dict(mesh)
        out["node_count"], out["element_count"] = tr_res.node_count, tr_res.element_count
        out["summary"] = {
            "min_temp_c": round(tr_res.min_temp_c, 4),
            "max_temp_c": round(tr_res.max_temp_c, 4),
            "time_steps": p["time_steps"],
        }
    elif kind == "NONLINEAR_STATIC":
        nl_res = solve_nonlinear_elastoplastic(
            mesh,
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            yield_strength_mpa=yld,
            tangent_modulus_mpa=float(p["tangent_modulus_mpa"]),
            restraints=restraints,
            loads=loads,
        )
        out["result"] = nl_res.to_dict(mesh)
        out["node_count"], out["element_count"] = nl_res.node_count, nl_res.element_count
        out["max_disp_mm"] = nl_res.max_disp_mm
        out["max_von_mises_mpa"] = nl_res.max_von_mises_mpa
        out["min_safety_factor"] = (
            yld / nl_res.max_von_mises_mpa if nl_res.max_von_mises_mpa > 1e-9 else 999.0
        )
        out["summary"] = {
            "max_plastic_strain": round(nl_res.max_plastic_strain, 6),
            "converged": nl_res.converged,
            "total_nr_iterations": nl_res.total_nr_iterations,
        }
    elif kind == "CONTACT":
        # Split single box into two touching halves along X when solved from box_dims
        mesh_b = generate_tet4_mesh(shape, size, box_dims=box_dims)
        dx = float(mesh.bbox_max[0] - mesh.bbox_min[0])
        mesh_b.nodes = mesh_b.nodes.copy()
        mesh_b.nodes[:, 0] += dx
        mesh_b.bbox_min = (mesh_b.bbox_min[0] + dx, mesh_b.bbox_min[1], mesh_b.bbox_min[2])
        mesh_b.bbox_max = (mesh_b.bbox_max[0] + dx, mesh_b.bbox_max[1], mesh_b.bbox_max[2])
        pairs = p.get("contact_pairs") or []
        ctype = str(pairs[0].get("contact_type", "BONDED")) if pairs else "BONDED"
        c_res = solve_contact_assembly(
            [
                ContactBodySpec("BodyA", mesh, e_mod, nu, yld),
                ContactBodySpec("BodyB", mesh_b, e_mod, nu, yld),
            ],
            [ContactPairSpec(0, 1, contact_type=ctype, normal=(1.0, 0.0, 0.0))],
            restraints=restraints,
            loads=loads,
        )
        out["result"] = c_res.to_dict()
        out["node_count"], out["element_count"] = c_res.total_nodes, c_res.total_elements
        out["max_disp_mm"] = c_res.max_disp_mm
        out["max_von_mises_mpa"] = c_res.max_von_mises_mpa
        out["summary"] = {
            "active_contact_nodes": c_res.active_contact_nodes,
            "iterations": c_res.iterations,
            "converged": c_res.converged,
        }
    elif p["element_order"] == 2:
        t10 = upgrade_tet4_to_tet10(mesh)
        res = solve_tet10_static(
            t10,
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            yield_strength_mpa=yld,
            restraints=restraints,
            loads=loads,
        )
        out["result"] = {
            "node_count": res.node_count,
            "element_count": res.element_count,
            "max_disp_mm": round(res.max_disp_mm, 6),
            "max_von_mises_mpa": round(res.max_von_mises_mpa, 4),
            "min_safety_factor": round(res.min_safety_factor, 4),
            "nodes": t10.nodes.round(5).tolist(),
            "displacements_mm": res.displacements_mm.round(6).tolist(),
            "von_mises_mpa": res.nodal_von_mises_mpa.round(4).tolist(),
            "safety_factor": res.nodal_safety_factor.round(4).tolist(),
        }
        out["node_count"], out["element_count"] = res.node_count, res.element_count
        out["max_disp_mm"] = res.max_disp_mm
        out["max_von_mises_mpa"] = res.max_von_mises_mpa
        out["min_safety_factor"] = res.min_safety_factor
    else:
        lin = solve_linear_static(
            mesh,
            youngs_modulus_mpa=e_mod,
            poissons_ratio=nu,
            yield_strength_mpa=yld,
            restraints=restraints,
            loads=loads,
        )
        out["result"] = lin.to_dict(mesh)
        out["node_count"], out["element_count"] = lin.node_count, lin.element_count
        out["max_disp_mm"] = lin.max_disp_mm
        out["max_von_mises_mpa"] = lin.max_von_mises_mpa
        out["min_safety_factor"] = lin.min_safety_factor
    if mesh.size_mm is not None and mesh.size_mm < size - 1e-9:  # refined to hold a thin wall
        out["summary"]["mesh_size_used_mm"] = mesh.size_mm
    for k in ("max_disp_mm", "max_von_mises_mpa", "min_safety_factor"):
        if out[k] is not None:
            out[k] = float(out[k])
    return out
