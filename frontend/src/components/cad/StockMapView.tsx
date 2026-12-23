"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { caeColorRamp, rampCss } from "@/lib/cad/cae";
import { stockMapArrays } from "@/lib/cad/stockMap";

export type StockMap = { heights: number[][]; blank: number[]; toolD: number };

/** 12/23: the stock as the cutting simulation leaves it, coloured by how deep each point was cut
 * (blue untouched, red deepest). The body it was cut for is hidden while this shows. */
export default function StockMapView({ map, onGroup, onClose }: { map: StockMap; onGroup: (g: THREE.Object3D | null) => void; onClose: () => void }) {
  const arrays = useMemo(() => stockMapArrays(map.heights, map.blank), [map]);

  useEffect(() => {
    const { positions, depth, indices, maxDepth } = arrays;
    const colors = new Float32Array(depth.length * 3);
    depth.forEach((d, k) => colors.set(caeColorRamp(maxDepth > 0 ? d / maxDepth : 0), 3 * k));
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    geom.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = "cam-stock-map";
    onGroup(mesh);
    return () => {
      onGroup(null);
      geom.dispose();
      mat.dispose();
    };
  }, [arrays, onGroup]);

  return (
    <section role="dialog" aria-label="깎인 모양 표시" className="absolute top-3 right-3 w-72 space-y-2 rounded-md border border-line bg-card p-3 text-sm shadow">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-foreground">절삭 시뮬레이션 깊이</h3>
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={onClose}>
          닫기
        </button>
      </div>
      <div>
        <div aria-hidden className="h-3 rounded" style={{ background: rampCss(false) }} />
        <div className="mt-1 flex justify-between font-mono text-xs">
          <span>0 mm</span>
          <span>{arrays.maxDepth.toLocaleString("ko-KR", { maximumFractionDigits: 2 })} mm</span>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        바깥 상자 소재를 Ø{map.toolD} 공구로 깎은 모양(격자 {map.heights.length}×{map.heights[0]?.length ?? 0}). 파랑은 그대로, 빨강은 가장 깊게 깎인 곳입니다.
      </p>
    </section>
  );
}
