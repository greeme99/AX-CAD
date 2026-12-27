import { describe, expect, it } from "vitest";
import { defaultMesh, freqText, historyLine, materialLabel, MATERIALS, quickProblem, sideLabel, sideRef, studyBody, verdict, waitSolved, type PastStudy, type QuickInput } from "./caeQuick";
import type { BBox } from "./mesh";

const bbox = { min: [0, 0, 0] as [number, number, number], max: [200, 20, 10] as [number, number, number] };
const q: QuickInput = { featureId: 7, bbox, fixed: "X-", loaded: "X+", forceN: 100, dir: "z", sign: -1, material: MATERIALS[0], meshMm: 5 };

describe("sideRef", () => {
  it("turns a box side into the solver's axis plane", () => {
    expect(sideRef(bbox, "X-")).toEqual({ axis: "x", value: 0 });
    expect(sideRef(bbox, "X+")).toEqual({ axis: "x", value: 200 });
    expect(sideRef(bbox, "Z+")).toEqual({ axis: "z", value: 10 });
  });
});

describe("defaultMesh", () => {
  it("is a tenth of the largest side, 1 to 50 mm", () => {
    expect(defaultMesh(bbox)).toBe(20);
    expect(defaultMesh({ min: [0, 0, 0], max: [5, 5, 5] })).toBe(1);
    expect(defaultMesh({ min: [0, 0, 0], max: [5000, 5, 5] })).toBe(50);
  });
});

describe("studyBody", () => {
  it("fixes one side and pushes the other, as a cantilever", () => {
    expect(studyBody(q)).toMatchObject({
      feature_id: 7,
      analysis_type: "STATIC",
      material_code: "SS400",
      mesh_size_mm: 5,
      restraints: [{ axis: "x", value: 0 }],
      loads: [{ type: "FORCE", face_ref: { axis: "x", value: 200 }, vector_n: [0, 0, -100] }],
    });
  });
  it("asks for natural frequencies with one side fixed and no load (Playbook-03)", () => {
    const pc = MATERIALS.find((m) => m.material_code === "PC")!;
    const b = studyBody({ ...q, kind: "MODAL", material: pc, loaded: "X-", forceN: 0 });
    expect(b).toEqual({
      feature_id: 7,
      analysis_type: "MODAL",
      material_code: "PC",
      youngs_modulus_mpa: 2400,
      poissons_ratio: 0.37,
      yield_strength_mpa: 62,
      density_kg_m3: 1200,
      mesh_size_mm: 5,
      mode_count: 3,
      restraints: [{ axis: "x", value: 0 }],
      loads: [],
    });
    expect(quickProblem({ ...q, kind: "MODAL", loaded: "X-", forceN: 0 })).toBeNull();
    expect("note" in studyBody({ ...q, material: pc })).toBe(false);
    expect(materialLabel(MATERIALS.find((m) => m.material_code === "C24")!)).toBe("C24 콘크리트 fck 24, 개략 검토 (압축강도 24 MPa)");
    expect(materialLabel(MATERIALS[0])).toBe("SS400 (항복 245 MPa)");
  });
  it("sends faces picked in 3D instead of a box side (12/23)", () => {
    const bore = { kind: "CYLINDER", mid: [0, 0, 5] as [number, number, number], area: 314.16, dir: [0, 0, 1] as [number, number, number], radius: 5 };
    const top = { kind: "PLANE", mid: [0, 0, 10] as [number, number, number], area: 1146, dir: [0, 0, 1] as [number, number, number] };
    const b = studyBody({ ...q, fixedFaces: [bore], loadedFaces: [top] });
    expect(b.restraints).toEqual([{ face_sigs: [bore] }]);
    expect(b.loads).toEqual([{ type: "FORCE", face_ref: { face_sigs: [top] }, vector_n: [0, 0, -100] }]);
    // a picked face may share a side name with the other one: only the same face is refused
    expect(quickProblem({ ...q, loaded: "X-", fixedFaces: [bore] })).toBe(null);
    expect(quickProblem({ ...q, fixedFaces: [bore], loadedFaces: [{ ...bore }] })).toBe("고정면과 하중면은 달라야 합니다");
    expect(quickProblem({ ...q, fixedFaces: Array(21).fill(bore) })).toBe("면은 20개까지 고를 수 있습니다");
    expect(studyBody({ ...q, kind: "MODAL", fixedFaces: [bore] }).restraints).toEqual([{ face_sigs: [bore] }]);
    expect(sideLabel({ face_sigs: [bore, top] }, bbox)).toBe("선택한 면 2개");
  });
});

describe("quickProblem", () => {
  it("accepts a sound setup and names what is wrong", () => {
    expect(quickProblem(q)).toBeNull();
    expect(quickProblem({ ...q, loaded: "X-" })).toBe("고정면과 하중면은 달라야 합니다");
    expect(quickProblem({ ...q, forceN: 0 })).toContain("하중");
    expect(quickProblem({ ...q, meshMm: 900 })).toContain("요소 크기");
    expect(quickProblem({ ...q, bbox: { min: [0, 0, 0], max: [0, 1, 1] } })).toBe("형상 크기를 읽지 못했습니다");
  });
});

describe("verdict", () => {
  it("reads the minimum safety factor", () => {
    expect(verdict(3)?.ok).toBe(true);
    expect(verdict(1.5)?.text).toContain("여유가 적음");
    expect(verdict(0.8)?.ok).toBe(false);
    expect(verdict(null)).toBeNull();
  });
});

describe("history", () => {
  const B: BBox = { min: [0, 0, 0], max: [200, 20, 10] };
  const past = (over: Partial<PastStudy> = {}): PastStudy => ({
    study_id: 7,
    status: "SOLVED",
    created_at: "2026-12-23T02:30:00Z",
    material_code: "SS400",
    restraints: [{ axis: "x", value: 0 }],
    loads: [{ face_ref: { axis: "x", value: 200 }, vector_n: [0, 0, -1000] }],
    node_count: 10,
    element_count: 20,
    max_disp_mm: 0.5,
    max_von_mises_mpa: 60,
    min_safety_factor: 4.083,
    ...over,
  });
  it("names the sides as they are now, or the plane when the body has changed", () => {
    expect(sideLabel({ axis: "x", value: 0 }, B)).toBe("왼쪽 (X−)");
    expect(sideLabel({ axis: "z", value: 10 }, B)).toBe("위 (Z+)");
    expect(sideLabel({ axis: "x", value: 150 }, B)).toBe("X=150");
    expect(sideLabel(undefined, B)).toBe("-");
  });
  it("reads one study in a line", () => {
    const line = historyLine(past(), B);
    expect(line.includes("SS400 · 고정 왼쪽 (X−) · 하중 오른쪽 (X+) 1,000 N · 안전율 4.08")).toBe(true);
    expect(historyLine(past({ status: "PENDING" }), B).endsWith("풀지 않음")).toBe(true);
    expect(historyLine(past({ status: "ERROR" }), B).endsWith("실패")).toBe(true); // the server's word (routes_cae)
    expect(historyLine(past({ status: "RUNNING" }), B).endsWith("해석 중")).toBe(true);
    const modal = past({ analysis_type: "MODAL", loads: [], summary_metrics: { frequencies_hz: [812.34, 2051] } });
    expect(historyLine(modal, B).endsWith("SS400 · 고정 왼쪽 (X−) · 고유진동수 1차 812.3 Hz · 2차 2,051 Hz")).toBe(true);
    expect(freqText([])).toBe("-");
  });
});

describe("waitSolved (12/28: background solve on the free host)", () => {
  const seq = (...xs: { status: string; error_code?: string; summary_metrics?: { error_message?: string } }[]) => {
    let i = 0;
    return async () => xs[Math.min(i++, xs.length - 1)];
  };
  const fast = { sleep: async () => {} };

  it("asks again while the server solves and returns the solved study", async () => {
    const got = await waitSolved(seq({ status: "RUNNING" }, { status: "RUNNING" }, { status: "SOLVED" }), fast);
    expect(got.status).toBe("SOLVED");
  });
  it("throws the server's own reason when the solve stopped", async () => {
    await expect(waitSolved(seq({ status: "ERROR", error_code: "CAE_TIMEOUT", summary_metrics: { error_message: "10분 안에 끝나지 않아" } }), fast)).rejects.toThrow("10분 안에");
  });
  it("says the server restarted when the study went back to unsolved", async () => {
    await expect(waitSolved(seq({ status: "PENDING" }), fast)).rejects.toThrow("다시 시작");
  });
  it("stops waiting at the limit", async () => {
    let t = 0;
    await expect(waitSolved(seq({ status: "RUNNING" }), { sleep: async () => void (t += 60_000), now: () => t, limitMs: 3 * 60_000 })).rejects.toThrow("3분이 지나도");
  });
});
