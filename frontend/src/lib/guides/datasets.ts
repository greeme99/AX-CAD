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
};

const loaders: Record<DatasetId, () => Promise<{ default: string }>> = {
  apartment84: () => import("./samples/apartment84"),
  office150: () => import("./samples/office150"),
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
