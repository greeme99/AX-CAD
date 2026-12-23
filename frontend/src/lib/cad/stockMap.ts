// 12/23: the cut stock from the CAM cutting simulation as a 3D surface. Pure arrays here; the
// component turns them into a Three.js mesh (cad-geometry rule: rendering vs geometry).

/** heights[ix][iy] is the stock top at a grid laid evenly over the blank's X and Y (stock_sim). */
export function stockMapArrays(heights: number[][], blank: number[]): { positions: Float32Array; depth: Float32Array; indices: Uint32Array; maxDepth: number } {
  const [x0, y0, , x1, y1, z1] = blank;
  const nx = heights.length;
  const ny = nx ? heights[0].length : 0;
  const positions = new Float32Array(nx * ny * 3);
  const depth = new Float32Array(nx * ny);
  let maxDepth = 0;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const k = i * ny + j;
      const z = heights[i][j];
      positions[3 * k] = nx > 1 ? x0 + ((x1 - x0) * i) / (nx - 1) : x0;
      positions[3 * k + 1] = ny > 1 ? y0 + ((y1 - y0) * j) / (ny - 1) : y0;
      positions[3 * k + 2] = z;
      depth[k] = Math.max(0, z1 - z);
      maxDepth = Math.max(maxDepth, depth[k]);
    }
  const quads = Math.max(0, nx - 1) * Math.max(0, ny - 1);
  const indices = new Uint32Array(quads * 6);
  let t = 0;
  for (let i = 0; i + 1 < nx; i++)
    for (let j = 0; j + 1 < ny; j++) {
      const a = i * ny + j;
      const b = a + ny;
      indices.set([a, b, a + 1, b, b + 1, a + 1], t);
      t += 6;
    }
  return { positions, depth, indices, maxDepth };
}
