use std::slice;

const STATUS_OK: i32 = 0;
const STATUS_ERROR: i32 = 1;
const SEG_STRIDE: usize = 7; // sx, sy, sz, ex, ey, ez, is_rapid

#[allow(clippy::too_many_arguments)]
fn run_stock_sim_impl(
    segs: &[f64],
    n_segs: usize,
    tool_diameter_mm: f64,
    xmin: f64,
    ymin: f64,
    zmin: f64,
    xmax: f64,
    ymax: f64,
    step: f64,
    nx: usize,
    ny: usize,
    is_ball_nose: bool,
    stock_z: &mut [f64],
) -> i32 {
    let dx = (xmax - xmin) / ((nx - 1) as f64);
    let dy = (ymax - ymin) / ((ny - 1) as f64);
    let radius = 0.5 * tool_diameter_mm;
    let r2_max = radius * radius;
    let r2_tol = r2_max + 1e-9;
    let sample_step = (0.5 * step).max(0.25);

    let mut rapid_collisions: i32 = 0;

    for s in 0..n_segs {
        let base = s * SEG_STRIDE;
        let sx = segs[base];
        let sy = segs[base + 1];
        let sz = segs[base + 2];
        let ex = segs[base + 3];
        let ey = segs[base + 4];
        let ez = segs[base + 5];
        let is_rapid = segs[base + 6] != 0.0;

        let dxs = ex - sx;
        let dys = ey - sy;
        let dzs = ez - sz;
        let seg_len = (dxs * dxs + dys * dys + dzs * dzs).sqrt();
        let n_samples = ((seg_len / sample_step).ceil() as usize + 1).max(2);
        let inv_n = 1.0 / ((n_samples - 1) as f64);

        if is_rapid {
            if ez > sz && dxs.abs() <= 1e-6 && dys.abs() <= 1e-6 {
                continue;
            }
            let mut collided = false;
            for k in 1..n_samples {
                let t = (k as f64) * inv_n;
                let px = sx + t * dxs;
                let py = sy + t * dys;
                let pz = sz + t * dzs;
                if px < xmin - radius
                    || px > xmax + radius
                    || py < ymin - radius
                    || py > ymax + radius
                {
                    continue;
                }
                let ix = ((px - xmin) / dx).round_ties_even() as isize;
                let iy = ((py - ymin) / dy).round_ties_even() as isize;
                let ix = ix.clamp(0, (nx as isize) - 1) as usize;
                let iy = iy.clamp(0, (ny as isize) - 1) as usize;
                if pz < stock_z[ix * ny + iy] - 1e-3 {
                    collided = true;
                    break;
                }
            }
            if collided {
                rapid_collisions += 1;
            }
            continue;
        }

        for k in 0..n_samples {
            let t = (k as f64) * inv_n;
            let px = sx + t * dxs;
            let py = sy + t * dys;
            let pz = sz + t * dzs;

            let ix0_f = ((px - radius - xmin) / dx).floor() as isize;
            let ix1_f = ((px + radius - xmin) / dx).ceil() as isize;
            let iy0_f = ((py - radius - ymin) / dy).floor() as isize;
            let iy1_f = ((py + radius - ymin) / dy).ceil() as isize;

            let ix0 = ix0_f.max(0) as usize;
            let ix1 = ix1_f.min((nx as isize) - 1);
            let iy0 = iy0_f.max(0) as usize;
            let iy1 = iy1_f.min((ny as isize) - 1);
            if ix0_f > ix1 || iy0_f > iy1 || ix1 < 0 || iy1 < 0 {
                continue;
            }
            let ix1 = ix1 as usize;
            let iy1 = iy1 as usize;
            if ix0 > ix1 || iy0 > iy1 {
                continue;
            }

            let flat_cut_z = pz.max(zmin);

            for ix in ix0..=ix1 {
                let gx = xmin + (ix as f64) * dx - px;
                let gx2 = gx * gx;
                if gx2 > r2_tol {
                    continue;
                }
                let row = ix * ny;
                for iy in iy0..=iy1 {
                    let gy = ymin + (iy as f64) * dy - py;
                    let r2 = gx2 + gy * gy;
                    if r2 <= r2_tol {
                        let cut_z = if is_ball_nose {
                            let h = (r2_max - r2).max(0.0).sqrt();
                            (pz + radius - h).max(zmin)
                        } else {
                            flat_cut_z
                        };
                        let idx = row + iy;
                        if cut_z < stock_z[idx] {
                            stock_z[idx] = cut_z;
                        }
                    }
                }
            }
        }
    }

    rapid_collisions
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn axcad_stock_sim_run(
    segs_ptr: *const f64,
    n_segs: usize,
    tool_diameter_mm: f64,
    xmin: f64,
    ymin: f64,
    zmin: f64,
    xmax: f64,
    ymax: f64,
    _zmax: f64,
    step: f64,
    nx: usize,
    ny: usize,
    is_ball_nose: i32,
    stock_z_ptr: *mut f64,
    out_rapid_collisions: *mut i32,
) -> i32 {
    if stock_z_ptr.is_null() || out_rapid_collisions.is_null() || nx < 2 || ny < 2 {
        return STATUS_ERROR;
    }
    if n_segs > 0 && segs_ptr.is_null() {
        return STATUS_ERROR;
    }
    let grid_len = match nx.checked_mul(ny) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    let seg_len = match n_segs.checked_mul(SEG_STRIDE) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    let segs = if n_segs == 0 {
        &[]
    } else {
        slice::from_raw_parts(segs_ptr, seg_len)
    };
    let stock_z = slice::from_raw_parts_mut(stock_z_ptr, grid_len);

    let collisions = run_stock_sim_impl(
        segs,
        n_segs,
        tool_diameter_mm,
        xmin,
        ymin,
        zmin,
        xmax,
        ymax,
        step,
        nx,
        ny,
        is_ball_nose != 0,
        stock_z,
    );
    *out_rapid_collisions = collisions;
    STATUS_OK
}

#[allow(clippy::too_many_arguments)]
fn drop_cutter_batch_impl(
    xs: &[f64],
    ys: &[f64],
    z: &[f64],
    qxy: &[f64],
    n_q: usize,
    radius: f64,
    is_ball: bool,
    out_z: &mut [f64],
) {
    let nx = xs.len();
    let ny = ys.len();
    let xmin = xs[0];
    let ymin = ys[0];
    let dx = if nx > 1 { xs[1] - xs[0] } else { 1.0 };
    let dy = if ny > 1 { ys[1] - ys[0] } else { 1.0 };
    let r2_max = radius * radius;
    let r2_tol = r2_max + 1e-9;

    for i in 0..n_q {
        let qx = qxy[i * 2];
        let qy = qxy[i * 2 + 1];

        let ix0_f = ((qx - radius - xmin) / dx).floor() as isize;
        let ix1_f = ((qx + radius - xmin) / dx).ceil() as isize;
        let iy0_f = ((qy - radius - ymin) / dy).floor() as isize;
        let iy1_f = ((qy + radius - ymin) / dy).ceil() as isize;

        let ix0 = ix0_f.max(0) as usize;
        let ix1 = ix1_f.min((nx as isize) - 1);
        let iy0 = iy0_f.max(0) as usize;
        let iy1 = iy1_f.min((ny as isize) - 1);

        let mut found = false;
        let mut best = f64::NEG_INFINITY;

        if ix1 >= 0 && iy1 >= 0 {
            let ix1 = ix1 as usize;
            let iy1 = iy1 as usize;
            if ix0 <= ix1 && iy0 <= iy1 {
                for (ix, &xv) in xs.iter().enumerate().take(ix1 + 1).skip(ix0) {
                    let gx = xv - qx;
                    let gx2 = gx * gx;
                    if gx2 > r2_tol {
                        continue;
                    }
                    let row = ix * ny;
                    for (iy, &yv) in ys.iter().enumerate().take(iy1 + 1).skip(iy0) {
                        let gy = yv - qy;
                        let r2 = gx2 + gy * gy;
                        if r2 <= r2_tol {
                            let zv = z[row + iy];
                            let cand = if is_ball {
                                zv - radius + (r2_max - r2).max(0.0).sqrt()
                            } else {
                                zv
                            };
                            if !found || cand > best {
                                best = cand;
                                found = true;
                            }
                        }
                    }
                }
            }
        }

        if !found {
            let ix = ((qx - xmin) / dx)
                .round_ties_even()
                .clamp(0.0, (nx - 1) as f64) as usize;
            let iy = ((qy - ymin) / dy)
                .round_ties_even()
                .clamp(0.0, (ny - 1) as f64) as usize;
            best = z[ix * ny + iy];
        }
        out_z[i] = best;
    }
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn axcad_drop_cutter_batch(
    xs_ptr: *const f64,
    nx: usize,
    ys_ptr: *const f64,
    ny: usize,
    z_ptr: *const f64,
    qxy_ptr: *const f64,
    n_q: usize,
    radius: f64,
    is_ball: i32,
    out_z_ptr: *mut f64,
) -> i32 {
    if xs_ptr.is_null() || ys_ptr.is_null() || z_ptr.is_null() || nx == 0 || ny == 0 {
        return STATUS_ERROR;
    }
    if n_q > 0 && (qxy_ptr.is_null() || out_z_ptr.is_null()) {
        return STATUS_ERROR;
    }
    let grid_len = match nx.checked_mul(ny) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    let q_len = match n_q.checked_mul(2) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    if n_q == 0 {
        return STATUS_OK;
    }
    let xs = slice::from_raw_parts(xs_ptr, nx);
    let ys = slice::from_raw_parts(ys_ptr, ny);
    let z = slice::from_raw_parts(z_ptr, grid_len);
    let qxy = slice::from_raw_parts(qxy_ptr, q_len);
    let out_z = slice::from_raw_parts_mut(out_z_ptr, n_q);

    drop_cutter_batch_impl(xs, ys, z, qxy, n_q, radius, is_ball != 0, out_z);
    STATUS_OK
}

fn rasterize_height_map_impl(tris: &[f64], n_tris: usize, xs: &[f64], ys: &[f64], z_grid: &mut [f64]) {
    let nx = xs.len();
    let ny = ys.len();
    if nx < 2 || ny < 2 || n_tris == 0 {
        return;
    }
    let xmin = xs[0];
    let ymin = ys[0];
    let dx = (xs[nx - 1] - xmin) / ((nx - 1) as f64);
    let dy = (ys[ny - 1] - ymin) / ((ny - 1) as f64);
    if dx <= 0.0 || dy <= 0.0 {
        return;
    }

    for t in 0..n_tris {
        let base = t * 9;
        let p0x = tris[base];
        let p0y = tris[base + 1];
        let p0z = tris[base + 2];
        let p1x = tris[base + 3];
        let p1y = tris[base + 4];
        let p1z = tris[base + 5];
        let p2x = tris[base + 6];
        let p2y = tris[base + 7];
        let p2z = tris[base + 8];

        let v0x = p1x - p0x;
        let v0y = p1y - p0y;
        let v1x = p2x - p0x;
        let v1y = p2y - p0y;
        let denom = v0x * v1y - v1x * v0y;
        if denom.abs() <= 1e-12 {
            continue;
        }
        let inv_denom = 1.0 / denom;

        let tx0 = p0x.min(p1x).min(p2x);
        let tx1 = p0x.max(p1x).max(p2x);
        let ty0 = p0y.min(p1y).min(p2y);
        let ty1 = p0y.max(p1y).max(p2y);

        let ix0_f = ((tx0 - xmin) / dx).floor() as isize;
        let ix1_f = ((tx1 - xmin) / dx).ceil() as isize;
        let iy0_f = ((ty0 - ymin) / dy).floor() as isize;
        let iy1_f = ((ty1 - ymin) / dy).ceil() as isize;

        let ix0 = ix0_f.max(0) as usize;
        let ix1 = ix1_f.min((nx as isize) - 1);
        let iy0 = iy0_f.max(0) as usize;
        let iy1 = iy1_f.min((ny as isize) - 1);
        if ix1 < 0 || iy1 < 0 {
            continue;
        }
        let ix1 = ix1 as usize;
        let iy1 = iy1 as usize;
        if ix0 > ix1 || iy0 > iy1 {
            continue;
        }

        let dz1 = p1z - p0z;
        let dz2 = p2z - p0z;

        for (ix, &xv) in xs.iter().enumerate().take(ix1 + 1).skip(ix0) {
            let px = xv - p0x;
            let row = ix * ny;
            for (iy, &yv) in ys.iter().enumerate().take(iy1 + 1).skip(iy0) {
                let py = yv - p0y;
                let u = (px * v1y - v1x * py) * inv_denom;
                let v = (v0x * py - px * v0y) * inv_denom;
                if u >= -1e-6 && v >= -1e-6 && (u + v) <= 1.0 + 1e-6 {
                    let zt = p0z + u * dz1 + v * dz2;
                    let idx = row + iy;
                    if zt > z_grid[idx] {
                        z_grid[idx] = zt;
                    }
                }
            }
        }
    }
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn axcad_rasterize_height_map(
    tris_ptr: *const f64,
    n_tris: usize,
    xs_ptr: *const f64,
    nx: usize,
    ys_ptr: *const f64,
    ny: usize,
    z_grid_ptr: *mut f64,
) -> i32 {
    if xs_ptr.is_null() || ys_ptr.is_null() || z_grid_ptr.is_null() || nx < 2 || ny < 2 {
        return STATUS_ERROR;
    }
    if n_tris > 0 && tris_ptr.is_null() {
        return STATUS_ERROR;
    }
    let grid_len = match nx.checked_mul(ny) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    let tri_len = match n_tris.checked_mul(9) {
        Some(v) => v,
        None => return STATUS_ERROR,
    };
    let tris = if n_tris == 0 {
        &[]
    } else {
        slice::from_raw_parts(tris_ptr, tri_len)
    };
    let xs = slice::from_raw_parts(xs_ptr, nx);
    let ys = slice::from_raw_parts(ys_ptr, ny);
    let z_grid = slice::from_raw_parts_mut(z_grid_ptr, grid_len);

    rasterize_height_map_impl(tris, n_tris, xs, ys, z_grid);
    STATUS_OK
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_flat_slot_and_detects_rapid_collision() {
        let nx = 21;
        let ny = 21;
        let mut stock_z = vec![10.0; nx * ny];
        // Cut along y=10 at z=5, then rapid through uncut area at z=8
        let segs = [
            0.0, 10.0, 5.0, 20.0, 10.0, 5.0, 0.0, // cut
            0.0, 2.0, 8.0, 20.0, 2.0, 8.0, 1.0, // rapid collision
        ];
        let cols = run_stock_sim_impl(
            &segs, 2, 4.0, 0.0, 0.0, 0.0, 20.0, 20.0, 1.0, nx, ny, false, &mut stock_z,
        );
        assert_eq!(cols, 1);
        assert!((stock_z[10 * ny + 10] - 5.0).abs() < 1e-9);
        assert!((stock_z[10 * ny + 2] - 10.0).abs() < 1e-9);
    }

    #[test]
    fn ball_nose_respects_zmin() {
        let nx = 11;
        let ny = 11;
        let mut stock_z = vec![10.0; nx * ny];
        let segs = [5.0, 5.0, 0.0, 5.0, 5.0, 0.0, 0.0];
        let cols = run_stock_sim_impl(
            &segs, 1, 6.0, 0.0, 0.0, 0.0, 10.0, 10.0, 1.0, nx, ny, true, &mut stock_z,
        );
        assert_eq!(cols, 0);
        assert!(stock_z.iter().all(|&z| z >= 0.0));
        assert!((stock_z[5 * ny + 5] - 0.0).abs() < 1e-9);
    }

    #[test]
    fn drop_cutter_handles_flat_and_ball() {
        let xs: Vec<f64> = (0..11).map(|i| i as f64).collect();
        let ys: Vec<f64> = (0..11).map(|i| i as f64).collect();
        let mut z = vec![0.0; 11 * 11];
        z[5 * 11 + 5] = 10.0;
        let qxy = [5.0, 5.0, 6.0, 5.0];
        let mut out_flat = [0.0; 2];
        let mut out_ball = [0.0; 2];
        drop_cutter_batch_impl(&xs, &ys, &z, &qxy, 2, 2.0, false, &mut out_flat);
        drop_cutter_batch_impl(&xs, &ys, &z, &qxy, 2, 2.0, true, &mut out_ball);
        assert!((out_flat[0] - 10.0).abs() < 1e-9);
        assert!((out_flat[1] - 10.0).abs() < 1e-9);
        assert!((out_ball[0] - 10.0).abs() < 1e-9);
        let expected = 10.0 - 2.0 + (4.0_f64 - 1.0).sqrt();
        assert!((out_ball[1] - expected).abs() < 1e-9);
    }

    #[test]
    fn rasterizes_sloped_triangle() {
        let xs: Vec<f64> = (0..5).map(|i| i as f64).collect();
        let ys: Vec<f64> = (0..5).map(|i| i as f64).collect();
        let mut z_grid = vec![-1.0; 25];
        let tris = [0.0, 0.0, 0.0, 4.0, 0.0, 4.0, 0.0, 4.0, 0.0];
        rasterize_height_map_impl(&tris, 1, &xs, &ys, &mut z_grid);
        assert!((z_grid[0] - 0.0).abs() < 1e-9);
        assert!((z_grid[2 * 5 + 1] - 2.0).abs() < 1e-9);
        assert!((z_grid[4 * 5 + 4] - (-1.0)).abs() < 1e-9);
    }
}
