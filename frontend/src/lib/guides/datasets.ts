import type { Dataset, DatasetId } from "./types";

// Sample drawings from docs/samples (core/dxf/sample_floorplans.py). Bundled as code so the download works
// in every build (PC bundle, server image, static preview) without a public/ folder or an API call.
export const DATASETS: Record<DatasetId, Dataset> = {
  apartment84: {
    id: "apartment84",
    label: "아파트 84㎡ 평면도",
    fileName: "AXCAD_Sample_Apartment_84m2.dxf",
    note: "3베이 아파트. 레이어 A-WALL·A-DOOR·A-WIND·A-FURN·A-KITCH·A-BATH, 표준 블록 38개, 표제란 포함",
  },
  office150: {
    id: "office150",
    label: "사무실 150㎡ 평면도",
    fileName: "AXCAD_Sample_Office_150m2.dxf",
    note: "IT 사무실. 레이어 A-WALL·A-DOOR·I-OFFC·E-LTNG·M-HVAC 등, 표준 블록 36개, 표제란 포함",
  },
  officeBefore: {
    id: "officeBefore",
    label: "사무실 레이아웃 변경 전",
    fileName: "AXCAD_Sample_Office_Layout_Before.dxf",
    note: "18 × 10 m. 오픈 사무실·탕비실·회의실·임원실, 실 외곽(A-AREA)·칸막이(A-PART)·문·창",
  },
  officeAfter: {
    id: "officeAfter",
    label: "사무실 레이아웃 변경 후",
    fileName: "AXCAD_Sample_Office_Layout_After.dxf",
    note: "회의실·임원실을 회의실 A·B와 포커스룸으로 재구성",
  },
  factoryBefore: {
    id: "factoryBefore",
    label: "공장 현재(변경 전)",
    fileName: "AXCAD_Sample_Factory_Before.dxf",
    note: "40 × 20 m. 조립·SMT 라인·창고, 천장형 실내기 4대(FIX-AC)와 냉매배관(P-REFR)",
  },
  factoryAcAfter: {
    id: "factoryAcAfter",
    label: "공장 시스템 에어컨 증설 후",
    fileName: "AXCAD_Sample_Factory_AC_After.dxf",
    note: "SMT 라인에 실내기 2대와 냉매배관 추가",
  },
  factoryCleanroomAfter: {
    id: "factoryCleanroomAfter",
    label: "공장 SMT 클린룸 설치 후",
    fileName: "AXCAD_Sample_Factory_Cleanroom_After.dxf",
    note: "SMT 라인을 ISO 7 클린룸·전실·지원구역으로 나눔, FFU 8대(FIX-FFU)·리턴 덕트(M-DUCT)",
  },
  house2f: {
    id: "house2f",
    label: "2층 주택 층별 평면도",
    fileName: "AXCAD_Sample_House_2F.dxf",
    note: "12 × 8 m, 벽 200. 레이어 1F-WALL·1F-DOOR·1F-WINDOW·2F-SLAB·BALCONY·2F-WALL·2F-WINDOW·ROOF (선으로 그린 닫힌 외곽)",
  },
  electronicsCase: {
    id: "electronicsCase",
    label: "소형 전자제품 케이스 외곽",
    fileName: "AXCAD_Sample_Electronics_Case.dxf",
    note: "120 × 80 mm 모서리 R8(선 4·호 4, CASE-OUTLINE), 나사 보스 Ø7/Ø2.5 4개(CASE-BOSS)",
  },
  housePlanImage: {
    id: "housePlanImage",
    label: "단층 주택 평면도 이미지 (치수 없음)",
    fileName: "AXCAD_Sample_House_Plan_Image.jpg",
    note: "720 × 509 픽셀, 150 dpi JPG. 방 3·욕실 2·거실·주방·다용도실·드레스룸·현관, 데크·포치. 치수·축척 표기 없음",
    mime: "image/jpeg",
  },
  housePlanTraced: {
    id: "housePlanTraced",
    label: "단층 주택 평면도 따라 그린 결과 (정답 예시)",
    fileName: "AXCAD_Sample_House_Plan_Traced.dxf",
    note: "벽 중심선 12,300 × 7,400 mm. 레이어 S-WALL·A-DOOR·A-WIND·ROOM(실 11개, 이름·면적)·A-DIM",
    mime: "application/dxf",
  },
  officePlanPdf: {
    id: "officePlanPdf",
    label: "소형 사무실 평면도 PDF (1:100, 치수 없음)",
    fileName: "AXCAD_Sample_Office_Plan.pdf",
    note: "A4 가로 벡터 PDF. 회의실·대표실·로비·탕비실·화장실·사무실, 외벽 200·칸막이 100, 문·창. 표제란에 축척 1:100만 표기",
    mime: "application/pdf",
  },
  officePlanTraced: {
    id: "officePlanTraced",
    label: "소형 사무실 평면도 따라 그린 결과 (정답 예시)",
    fileName: "AXCAD_Sample_Office_Plan_Traced.dxf",
    note: "벽 중심선 10,800 × 7,200 mm. 레이어 S-WALL·A-DOOR·A-WIND·ROOM(실 6개, 이름·면적)·A-DIM",
    mime: "application/dxf",
  },
  spurGear: {
    id: "spurGear",
    label: "평기어 m2 z20 치형 도면",
    fileName: "AXCAD_Sample_Spur_Gear_m2z20.dxf",
    note: "압력각 20° 인벌류트 치형 선 400개와 축 구멍 Ø10(GEAR), 피치원 보조선(GEAR-PITCH)",
  },
};

const loaders: Record<DatasetId, () => Promise<{ default: string }>> = {
  apartment84: () => import("./samples/apartment84"),
  office150: () => import("./samples/office150"),
  officeBefore: () => import("./samples/officeBefore"),
  officeAfter: () => import("./samples/officeAfter"),
  factoryBefore: () => import("./samples/factoryBefore"),
  factoryAcAfter: () => import("./samples/factoryAcAfter"),
  factoryCleanroomAfter: () => import("./samples/factoryCleanroomAfter"),
  house2f: () => import("./samples/house2f"),
  electronicsCase: () => import("./samples/electronicsCase"),
  spurGear: () => import("./samples/spurGear"),
  housePlanImage: () => import("./samples/housePlanImage"),
  housePlanTraced: () => import("./samples/housePlanTraced"),
  officePlanPdf: () => import("./samples/officePlanPdf"),
  officePlanTraced: () => import("./samples/officePlanTraced"),
};

export async function datasetText(id: DatasetId): Promise<string> {
  return (await loaders[id]()).default;
}

/** Save the sample file through the browser's download (no server round trip). */
export async function downloadDataset(id: DatasetId): Promise<void> {
  const { mime } = DATASETS[id];
  const blob = mime
    ? new Blob([Uint8Array.from(atob(await datasetText(id)), (c) => c.charCodeAt(0))], { type: mime })
    : new Blob([await datasetText(id)], { type: "application/dxf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = DATASETS[id].fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
