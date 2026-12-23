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
};

const loaders: Record<DatasetId, () => Promise<{ default: string }>> = {
  apartment84: () => import("./samples/apartment84"),
  office150: () => import("./samples/office150"),
  officeBefore: () => import("./samples/officeBefore"),
  officeAfter: () => import("./samples/officeAfter"),
  factoryBefore: () => import("./samples/factoryBefore"),
  factoryAcAfter: () => import("./samples/factoryAcAfter"),
  factoryCleanroomAfter: () => import("./samples/factoryCleanroomAfter"),
};

export async function datasetText(id: DatasetId): Promise<string> {
  return (await loaders[id]()).default;
}

/** Save the sample DXF through the browser's download (no server round trip). */
export async function downloadDataset(id: DatasetId): Promise<void> {
  const blob = new Blob([await datasetText(id)], { type: "application/dxf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = DATASETS[id].fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
