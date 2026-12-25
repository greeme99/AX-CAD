// E2E: lazy-loaded routers + Rust CAM post-processor & G-code verifier through the live proxy stack.
import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_PW, apiCall, apiToken, need } from "./helpers";

const run = Date.now().toString(36);

test("lazy routers and Rust CAM post/verify pipeline", async ({ request }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const tok = await apiToken(request, ADMIN, ADMIN_PW);
  const auth = { Authorization: `Bearer ${tok}` };

  // 1. Verify lazy-loaded routers wake up cleanly on first HTTP hit.
  const tools = await apiCall(request, tok, "GET", "/api/cam/tools");
  expect(Array.isArray(tools.tools)).toBe(true);
  expect(tools.tools.length).toBeGreaterThan(0);

  const templates = await apiCall(request, tok, "GET", "/api/construction-sim/templates");
  expect(Array.isArray(templates.templates)).toBe(true);

  const solved = await apiCall(request, tok, "POST", "/api/constraint2d/solve", {
    entities: [
      {
        handle: "L1",
        dxf_type: "LINE",
        geom: { start: [0, 0], end: [100, 10] },
      },
    ],
    constraints: [{ type: "HORIZONTAL", refs: [{ handle: "L1", p: "edge" }] }],
  });
  expect(solved.entities).toBeTruthy();

  // 2. Verify CAM pocket -> Fanuc/Siemens/Heidenhain/Laser NC -> verify-gcode (OK + fallback error).
  const project = await apiCall(request, tok, "POST", "/api/projects", {
    project_code: `E2E-CAM-${run}`,
    project_name: `CAM Rust ${run}`,
  });
  const doc = await apiCall(request, tok, "POST", `/api/projects/${project.project_id}/documents`, {
    doc_no: `CM-${run}`,
    doc_type: "DRAWING",
    title: "CAM Rust E2E",
  });

  const outer = Array.from({ length: 24 }, (_, i) => {
    const a = (2 * Math.PI * i) / 24;
    return [60 * Math.cos(a), 60 * Math.sin(a)];
  });

  const targets = ["FANUC_MILL", "SIEMENS_840D", "HEIDENHAIN_TNC", "GENERIC_LASER"] as const;
  let fanucSetupId = 0;
  let fanucGcode = "";

  for (const postTarget of targets) {
    const setup = await apiCall(request, tok, "POST", `/api/documents/${doc.document_id}/cam/setups`, {
      kind: postTarget === "GENERIC_LASER" ? "LASER_2D" : "MILL_25D",
      post_target: postTarget,
    });
    await apiCall(request, tok, "POST", `/api/cam/setups/${setup.setup_id}/operations`, {
      op_type: postTarget === "GENERIC_LASER" ? "LASER_CUT" : "POCKET",
      tool_code: tools.tools[0].tool_code,
      params:
        postTarget === "GENERIC_LASER"
          ? { loops: [outer], depth_mm: 2.0 }
          : { outer, islands: [], depth_mm: 6.0 },
    });
    const ncResp = await request.get(`/api/cam/setups/${setup.setup_id}/gcode?program_name=O1001`, {
      headers: auth,
    });
    expect(ncResp.ok(), `${postTarget} gcode (${ncResp.status()})`).toBe(true);
    const ncText = await ncResp.text();
    expect(ncText.length).toBeGreaterThan(100);
    if (postTarget === "FANUC_MILL") {
      fanucSetupId = setup.setup_id;
      fanucGcode = ncText;
    }
  }

  // Valid NC should pass Rust axcad_gcode_verify fast-path.
  const okVer = await apiCall(request, tok, "POST", `/api/cam/setups/${fanucSetupId}/verify-gcode`, {
    gcode: fanucGcode,
  });
  expect(okVer.ok).toBe(true);
  expect(okVer.segment_count).toBeGreaterThan(0);

  // Out-of-bounds NC must fall back cleanly to Python and report exact error.
  const badVer = await apiCall(request, tok, "POST", `/api/cam/setups/${fanucSetupId}/verify-gcode`, {
    gcode: "G90\nS1000 M03\nG00 X999.0 Y0.0 Z0.0\n",
  });
  expect(badVer.ok).toBe(false);
  expect(badVer.errors.length).toBeGreaterThan(0);
});
