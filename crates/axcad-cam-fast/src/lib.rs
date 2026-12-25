use std::slice;

const STATUS_OK: i32 = 0;
const STATUS_ERROR: i32 = 1;
const STATUS_FALLBACK: i32 = 2;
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

fn parse_gcode_number(bytes: &[u8], start: usize) -> Option<(f64, usize)> {
    let n = bytes.len();
    let mut i = start;
    if i < n && (bytes[i] == b'-' || bytes[i] == b'+') {
        i += 1;
    }
    let digits_start = i;
    while i < n && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == digits_start {
        return None;
    }
    if i < n && bytes[i] == b'.' {
        let dot_pos = i;
        i += 1;
        let frac_start = i;
        while i < n && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == frac_start {
            i = dot_pos;
        }
    }
    let s = std::str::from_utf8(&bytes[start..i]).ok()?;
    let val = s.parse::<f64>().ok()?;
    if !val.is_finite() {
        return None;
    }
    Some((val, i))
}

fn contains_bytes(hay: &[u8], needle: &[u8]) -> bool {
    if needle.len() > hay.len() {
        return false;
    }
    hay.windows(needle.len()).any(|w| w == needle)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum MotionMode {
    Rapid,
    Cut,
    ArcCw,
    ArcCcw,
}

fn gcode_verify_impl(
    data: &[u8],
    limits: &[f64; 10],
    out_scalars: &mut [f64; 8],
    out_counts: &mut [usize; 3],
) -> i32 {
    if data.iter().any(|&b| b >= 0x80) {
        return STATUS_FALLBACK;
    }
    let (x_min, x_max, y_min, y_max, z_min, z_max, a_min, a_max, max_rpm, max_feed) = (
        limits[0], limits[1], limits[2], limits[3], limits[4], limits[5], limits[6], limits[7],
        limits[8], limits[9],
    );

    let mut motion_mode = MotionMode::Rapid;
    let mut abs_mode = true;
    let mut spindle_on = false;
    let mut rtcp_on = false;
    let mut rtcp_blocks: usize = 0;

    let mut cx = 0.0_f64;
    let mut cy = 0.0_f64;
    let mut cz = 0.0_f64;
    let mut ca = 0.0_f64;
    let mut known_x = false;
    let mut known_y = false;
    let mut known_z = false;

    let mut cycle_on = false;
    let mut cycle_z = 0.0_f64;
    let mut cycle_r = 0.0_f64;
    let mut return_initial = true;

    let mut feed = 0.0_f64;
    let mut max_rpm_seen = 0.0_f64;
    let mut max_feed_seen = 0.0_f64;
    let mut has_bounds = false;
    let mut min_x = 0.0_f64;
    let mut min_y = 0.0_f64;
    let mut min_z = 0.0_f64;
    let mut max_x = 0.0_f64;
    let mut max_y = 0.0_f64;
    let mut max_z = 0.0_f64;

    let mut line_count: usize = 0;
    let mut segment_count: usize = 0;
    let mut clean: Vec<u8> = Vec::with_capacity(128);

    let mut pos = 0usize;
    let total = data.len();
    while pos < total {
        let line_start = pos;
        while pos < total && data[pos] != b'\n' && data[pos] != b'\r' {
            pos += 1;
        }
        let raw = &data[line_start..pos];
        if pos < total {
            if data[pos] == b'\r' && pos + 1 < total && data[pos + 1] == b'\n' {
                pos += 2;
            } else {
                pos += 1;
            }
        }
        line_count += 1;

        clean.clear();
        let mut in_paren = false;
        for &b in raw {
            if in_paren {
                if b == b')' {
                    in_paren = false;
                }
                continue;
            }
            if b == b'(' {
                in_paren = true;
                continue;
            }
            if b == b';' {
                break;
            }
            clean.push(b.to_ascii_uppercase());
        }
        if in_paren {
            return STATUS_FALLBACK;
        }

        let mut s = 0usize;
        let mut e = clean.len();
        while s < e && clean[s].is_ascii_whitespace() {
            s += 1;
        }
        while e > s && clean[e - 1].is_ascii_whitespace() {
            e -= 1;
        }
        let mut line = &clean[s..e];
        if line.is_empty() || line == b"%" {
            continue;
        }
        if line[0] == b'O' && !line.iter().any(|b| b.is_ascii_whitespace()) {
            continue;
        }

        if contains_bytes(line, b"TRAORI")
            || contains_bytes(line, b"G43.4")
            || contains_bytes(line, b"M128")
        {
            rtcp_on = true;
        }
        if contains_bytes(line, b"TRAFOOF")
            || contains_bytes(line, b"G49")
            || contains_bytes(line, b"M129")
        {
            rtcp_on = false;
        }

        if line[0].is_ascii_digit() {
            let mut j = 0usize;
            while j < line.len() && line[j].is_ascii_digit() {
                j += 1;
            }
            if j < line.len() && line[j].is_ascii_whitespace() {
                while j < line.len() && line[j].is_ascii_whitespace() {
                    j += 1;
                }
                line = &line[j..];
            }
        }
        if line.starts_with(b"L ") {
            motion_mode = if contains_bytes(line, b"FMAX") {
                MotionMode::Rapid
            } else {
                MotionMode::Cut
            };
        }

        let mut has_x = false;
        let mut has_y = false;
        let mut has_z = false;
        let mut has_a = false;
        let mut has_c = false;
        let mut has_r = false;
        let mut has_s = false;
        let mut has_f = false;
        let mut vx = 0.0_f64;
        let mut vy = 0.0_f64;
        let mut vz = 0.0_f64;
        let mut va = 0.0_f64;
        let mut vr = 0.0_f64;
        let mut vs = 0.0_f64;
        let mut vf = 0.0_f64;

        let mut i = 0usize;
        while i < line.len() {
            let ch = line[i];
            if ch.is_ascii_uppercase() {
                if let Some((val, next_i)) = parse_gcode_number(line, i + 1) {
                    match ch {
                        b'X' => {
                            has_x = true;
                            vx = val;
                        }
                        b'Y' => {
                            has_y = true;
                            vy = val;
                        }
                        b'Z' => {
                            has_z = true;
                            vz = val;
                        }
                        b'A' => {
                            has_a = true;
                            va = val;
                        }
                        b'C' => {
                            has_c = true;
                        }
                        b'R' => {
                            has_r = true;
                            vr = val;
                        }
                        b'F' => {
                            has_f = true;
                            vf = val;
                        }
                        b'S' => {
                            has_s = true;
                            vs = val;
                        }
                        b'G' => {
                            let gi = (val * 10.0).round() as i64;
                            match gi {
                                0 => motion_mode = MotionMode::Rapid,
                                10 => motion_mode = MotionMode::Cut,
                                20 => motion_mode = MotionMode::ArcCw,
                                30 => motion_mode = MotionMode::ArcCcw,
                                730 | 810 | 820 | 830 | 850 | 860 | 890 => cycle_on = true,
                                800 => cycle_on = false,
                                980 => return_initial = true,
                                990 => return_initial = false,
                                900 => abs_mode = true,
                                910 => abs_mode = false,
                                _ => {}
                            }
                        }
                        b'M' => {
                            let mi = val.round() as i64;
                            if mi == 3 || mi == 4 {
                                spindle_on = true;
                            } else if mi == 5 {
                                spindle_on = false;
                            }
                        }
                        _ => {}
                    }
                    i = next_i;
                    continue;
                }
            }
            i += 1;
        }

        if has_s {
            if vs > max_rpm_seen {
                max_rpm_seen = vs;
            }
            if vs > max_rpm {
                return STATUS_FALLBACK;
            }
        }
        if has_f {
            feed = vf;
            if feed > max_feed_seen {
                max_feed_seen = feed;
            }
            if feed > max_feed {
                return STATUS_FALLBACK;
            }
        }

        if cycle_on {
            if has_z {
                cycle_z = vz;
            }
            if has_r {
                cycle_r = vr;
            }
        }
        let has_axis = has_x || has_y || has_z || has_a || has_c;
        if cycle_on && has_axis && abs_mode {
            let hx = if has_x { vx } else { cx };
            let hy = if has_y { vy } else { cy };
            if !(x_min <= hx && hx <= x_max)
                || !(y_min <= hy && hy <= y_max)
                || !(z_min <= cycle_z && cycle_z <= z_max)
                || !(z_min <= cycle_r && cycle_r <= z_max)
            {
                return STATUS_FALLBACK;
            }
            if !spindle_on || feed <= 0.0 {
                return STATUS_FALLBACK;
            }
            let z0 = if known_z { cz } else { cycle_r };
            let back = if return_initial { z0 } else { cycle_r };
            let mut prev = if known_x && known_y {
                (cx, cy, z0)
            } else {
                (hx, hy, z0)
            };
            let pts = [(hx, hy, z0), (hx, hy, cycle_r), (hx, hy, cycle_z), (hx, hy, back)];
            let start_idx = if known_x && known_y { 0 } else { 1 };
            for &pt in &pts[start_idx..] {
                if pt != prev {
                    segment_count += 1;
                    prev = pt;
                }
            }
            known_x = true;
            known_y = true;
            known_z = true;
            cx = hx;
            cy = hy;
            cz = back;
            let zlo = cycle_z.min(cz);
            let zhi = cycle_z.max(cz);
            if !has_bounds {
                min_x = cx;
                max_x = cx;
                min_y = cy;
                max_y = cy;
                min_z = zlo;
                max_z = zhi;
                has_bounds = true;
            } else {
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);
                min_z = min_z.min(zlo);
                max_z = max_z.max(zhi);
            }
            continue;
        }
        if has_axis {
            let nx = if has_x {
                if abs_mode { vx } else { cx + vx }
            } else {
                cx
            };
            let ny = if has_y {
                if abs_mode { vy } else { cy + vy }
            } else {
                cy
            };
            let nz = if has_z {
                if abs_mode { vz } else { cz + vz }
            } else {
                cz
            };
            let na = if has_a {
                if abs_mode { va } else { ca + va }
            } else {
                ca
            };

            if !(x_min <= nx && nx <= x_max)
                || !(y_min <= ny && ny <= y_max)
                || !(z_min <= nz && nz <= z_max)
                || !(a_min <= na && na <= a_max)
            {
                return STATUS_FALLBACK;
            }
            if motion_mode != MotionMode::Rapid && (!spindle_on || feed <= 0.0) {
                return STATUS_FALLBACK;
            }

            let start_known = known_x && known_y && known_z;
            if abs_mode {
                if has_x {
                    known_x = true;
                }
                if has_y {
                    known_y = true;
                }
                if has_z {
                    known_z = true;
                }
            }
            if start_known && (nx != cx || ny != cy || nz != cz) {
                segment_count += 1;
            }
            if rtcp_on {
                rtcp_blocks += 1;
            }
            cx = nx;
            cy = ny;
            cz = nz;
            ca = na;
            if !has_bounds {
                min_x = cx;
                max_x = cx;
                min_y = cy;
                max_y = cy;
                min_z = cz;
                max_z = cz;
                has_bounds = true;
            } else {
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);
                min_z = min_z.min(cz);
                max_z = max_z.max(cz);
            }
        }
    }

    if has_bounds {
        out_scalars[0] = min_x;
        out_scalars[1] = min_y;
        out_scalars[2] = min_z;
        out_scalars[3] = max_x;
        out_scalars[4] = max_y;
        out_scalars[5] = max_z;
    } else {
        out_scalars[0] = 0.0;
        out_scalars[1] = 0.0;
        out_scalars[2] = 0.0;
        out_scalars[3] = 0.0;
        out_scalars[4] = 0.0;
        out_scalars[5] = 0.0;
    }
    out_scalars[6] = max_rpm_seen;
    out_scalars[7] = max_feed_seen;
    out_counts[0] = line_count;
    out_counts[1] = segment_count;
    out_counts[2] = rtcp_blocks;
    STATUS_OK
}

#[no_mangle]
pub unsafe extern "C" fn axcad_gcode_verify(
    data: *const u8,
    len: usize,
    limits: *const f64,
    out_scalars: *mut f64,
    out_counts: *mut usize,
) -> i32 {
    if limits.is_null() || out_scalars.is_null() || out_counts.is_null() {
        return STATUS_ERROR;
    }
    if len > 0 && data.is_null() {
        return STATUS_ERROR;
    }
    let bytes = if len == 0 {
        &[]
    } else {
        slice::from_raw_parts(data, len)
    };
    let lim_slice = slice::from_raw_parts(limits, 10);
    let mut lim = [0.0_f64; 10];
    lim.copy_from_slice(lim_slice);
    let mut sc = [0.0_f64; 8];
    let mut ct = [0usize; 3];
    let rc = gcode_verify_impl(bytes, &lim, &mut sc, &mut ct);
    if rc == STATUS_OK {
        slice::from_raw_parts_mut(out_scalars, 8).copy_from_slice(&sc);
        slice::from_raw_parts_mut(out_counts, 3).copy_from_slice(&ct);
    }
    rc
}

fn post_fanuc_mill_impl(segs: &[f64], n_segs: usize) -> Result<String, i32> {
    use std::fmt::Write as _;
    const STRIDE: usize = 7; // kind, ex, ey, ez, i_off, j_off, feed
    if segs.len() < n_segs.saturating_mul(STRIDE) {
        return Err(STATUS_ERROR);
    }
    let mut out = String::with_capacity(n_segs.saturating_mul(42));
    for idx in 0..n_segs {
        let base = idx * STRIDE;
        let kind = segs[base] as i32;
        let ex = segs[base + 1];
        let ey = segs[base + 2];
        let ez = segs[base + 3];
        if !ex.is_finite() || !ey.is_finite() || !ez.is_finite() {
            return Err(STATUS_FALLBACK);
        }
        if idx > 0 {
            out.push('\n');
        }
        match kind {
            0 => {
                let _ = write!(out, "G00 X{ex:.3} Y{ey:.3} Z{ez:.3}");
            }
            1 => {
                let f = segs[base + 6];
                if !f.is_finite() {
                    return Err(STATUS_FALLBACK);
                }
                let _ = write!(out, "G01 X{ex:.3} Y{ey:.3} Z{ez:.3} F{f:.3}");
            }
            2 | 3 => {
                let i_off = segs[base + 4];
                let j_off = segs[base + 5];
                let f = segs[base + 6];
                if !i_off.is_finite() || !j_off.is_finite() || !f.is_finite() {
                    return Err(STATUS_FALLBACK);
                }
                let code = if kind == 2 { "G02" } else { "G03" };
                let _ = write!(
                    out,
                    "{code} X{ex:.3} Y{ey:.3} Z{ez:.3} I{i_off:.3} J{j_off:.3} F{f:.3}"
                );
            }
            _ => return Err(STATUS_FALLBACK),
        }
    }
    Ok(out)
}

#[no_mangle]
pub unsafe extern "C" fn axcad_post_fanuc_mill(
    segs_ptr: *const f64,
    n_segs: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if out_ptr.is_null() || out_len.is_null() {
        return STATUS_ERROR;
    }
    if n_segs == 0 {
        *out_ptr = std::ptr::null_mut();
        *out_len = 0;
        return STATUS_OK;
    }
    if segs_ptr.is_null() {
        return STATUS_ERROR;
    }
    let Some(total) = n_segs.checked_mul(7) else {
        return STATUS_ERROR;
    };
    let segs = slice::from_raw_parts(segs_ptr, total);
    match post_fanuc_mill_impl(segs, n_segs) {
        Ok(s) => {
            let mut boxed = s.into_bytes().into_boxed_slice();
            *out_len = boxed.len();
            *out_ptr = boxed.as_mut_ptr();
            std::mem::forget(boxed);
            STATUS_OK
        }
        Err(rc) => rc,
    }
}

#[no_mangle]
pub unsafe extern "C" fn axcad_cam_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(slice::from_raw_parts_mut(ptr, len)));
    }
}

fn post_segments_impl(
    segs: &[f64],
    n_segs: usize,
    dialect: i32,
    laser_power_i: i32,
    beam_on_in: bool,
) -> Result<(String, bool), i32> {
    use std::fmt::Write as _;
    const STRIDE: usize = 7; // kind, ex, ey, ez, i_off, j_off, feed
    if segs.len() < n_segs.saturating_mul(STRIDE) {
        return Err(STATUS_ERROR);
    }
    let mut beam_on = beam_on_in;
    let mut out = String::with_capacity(n_segs.saturating_mul(42));
    for idx in 0..n_segs {
        let base = idx * STRIDE;
        let kind = segs[base] as i32;
        let ex = segs[base + 1];
        let ey = segs[base + 2];
        let ez = segs[base + 3];
        if !ex.is_finite() || !ey.is_finite() || !ez.is_finite() {
            return Err(STATUS_FALLBACK);
        }
        if idx > 0 {
            out.push('\n');
        }
        match dialect {
            // Siemens Sinumerik 840D
            1 => {
                if kind == 0 {
                    let _ = write!(out, "G0 X{ex:.3} Y{ey:.3} Z{ez:.3}");
                } else {
                    let f = segs[base + 6];
                    if !f.is_finite() {
                        return Err(STATUS_FALLBACK);
                    }
                    let _ = write!(out, "G1 X{ex:.3} Y{ey:.3} Z{ez:.3} F{f:.3}");
                }
            }
            // Heidenhain TNC (unnumbered lines; caller prepends line numbers)
            2 => {
                if kind == 0 {
                    let _ = write!(out, "L X{ex:.3} Y{ey:.3} Z{ez:.3} FMAX");
                } else {
                    let f = segs[base + 6];
                    if !f.is_finite() {
                        return Err(STATUS_FALLBACK);
                    }
                    let f_i = f.round() as i64;
                    let _ = write!(out, "L X{ex:.3} Y{ey:.3} Z{ez:.3} F{f_i}");
                }
            }
            // Generic 2D laser
            3 => {
                if kind == 0 {
                    if beam_on {
                        out.push_str("M05\n");
                        beam_on = false;
                    }
                    let _ = write!(out, "G00 X{ex:.3} Y{ey:.3}");
                } else {
                    if !beam_on {
                        let _ = write!(out, "M03 S{laser_power_i}\n");
                        beam_on = true;
                    }
                    let f = segs[base + 6];
                    if !f.is_finite() {
                        return Err(STATUS_FALLBACK);
                    }
                    if kind == 2 || kind == 3 {
                        let i_off = segs[base + 4];
                        let j_off = segs[base + 5];
                        if !i_off.is_finite() || !j_off.is_finite() {
                            return Err(STATUS_FALLBACK);
                        }
                        let code = if kind == 2 { "G02" } else { "G03" };
                        let _ = write!(
                            out,
                            "{code} X{ex:.3} Y{ey:.3} I{i_off:.3} J{j_off:.3} F{f:.3}"
                        );
                    } else {
                        let _ = write!(out, "G01 X{ex:.3} Y{ey:.3} F{f:.3}");
                    }
                }
            }
            // Fanuc 2-axis CNC lathe
            4 => {
                if kind == 0 {
                    let _ = write!(out, "G00 X{ex:.3} Z{ez:.3}");
                } else {
                    let f = segs[base + 6];
                    if !f.is_finite() {
                        return Err(STATUS_FALLBACK);
                    }
                    let _ = write!(out, "G01 X{ex:.3} Z{ez:.3} F{f:.3}");
                }
            }
            _ => return Err(STATUS_FALLBACK),
        }
    }
    Ok((out, beam_on))
}

#[no_mangle]
pub unsafe extern "C" fn axcad_post_segments(
    segs_ptr: *const f64,
    n_segs: usize,
    dialect: i32,
    laser_power_i: i32,
    beam_on_in: i32,
    beam_on_out: *mut i32,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if out_ptr.is_null() || out_len.is_null() || beam_on_out.is_null() {
        return STATUS_ERROR;
    }
    if n_segs == 0 {
        *out_ptr = std::ptr::null_mut();
        *out_len = 0;
        *beam_on_out = beam_on_in;
        return STATUS_OK;
    }
    if segs_ptr.is_null() {
        return STATUS_ERROR;
    }
    let Some(total) = n_segs.checked_mul(7) else {
        return STATUS_ERROR;
    };
    let segs = slice::from_raw_parts(segs_ptr, total);
    match post_segments_impl(segs, n_segs, dialect, laser_power_i, beam_on_in != 0) {
        Ok((s, beam_after)) => {
            let mut boxed = s.into_bytes().into_boxed_slice();
            *out_len = boxed.len();
            *out_ptr = boxed.as_mut_ptr();
            *beam_on_out = if beam_after { 1 } else { 0 };
            std::mem::forget(boxed);
            STATUS_OK
        }
        Err(rc) => rc,
    }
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

    #[test]
    fn verifies_valid_gcode_and_falls_back_on_error_or_warning() {
        let lim = [-500.0, 500.0, -400.0, 400.0, -300.0, 300.0, -120.0, 120.0, 24000.0, 15000.0];
        let mut sc = [0.0; 8];
        let mut ct = [0usize; 3];
        let ok_nc = b"%\nO0001\n(COMMENT)\nG90 G17 G21\nS12000 M03\nG00 X0.0 Y0.0 Z20.0\nG01 X50.0 Y25.0 Z-5.0 F1000.0\nM05\nM30\n%\n";
        assert_eq!(gcode_verify_impl(ok_nc, &lim, &mut sc, &mut ct), STATUS_OK);
        assert_eq!(ct[0], 10);
        assert_eq!(ct[1], 1);
        assert!((sc[0] - 0.0).abs() < 1e-9);
        assert!((sc[3] - 50.0).abs() < 1e-9);
        assert!((sc[2] - (-5.0)).abs() < 1e-9);
        assert!((sc[6] - 12000.0).abs() < 1e-9);
        assert!((sc[7] - 1000.0).abs() < 1e-9);

        // Out-of-bounds X falls back so Python formats exact error message
        let bad_nc = b"G90\nS1000 M03\nG00 X999.0 Y0.0 Z0.0\n";
        assert_eq!(gcode_verify_impl(bad_nc, &lim, &mut sc, &mut ct), STATUS_FALLBACK);

        // Cutting move with spindle OFF falls back for warning
        let warn_nc = b"G90\nG01 X10.0 Y0.0 Z0.0 F500.0\n";
        assert_eq!(gcode_verify_impl(warn_nc, &lim, &mut sc, &mut ct), STATUS_FALLBACK);
    }

    #[test]
    fn formats_fanuc_mill_segments() {
        let segs = [
            0.0, 1.0, 2.0, 20.0, 0.0, 0.0, 0.0, // RAPID
            1.0, 10.5, -3.25, -5.0, 0.0, 0.0, 1200.0, // CUT
            2.0, 20.0, 0.0, -5.0, 5.0, 0.0, 800.0, // ARC_CW
        ];
        let out = post_fanuc_mill_impl(&segs, 3).expect("should format");
        assert_eq!(
            out,
            "G00 X1.000 Y2.000 Z20.000\n\
             G01 X10.500 Y-3.250 Z-5.000 F1200.000\n\
             G02 X20.000 Y0.000 Z-5.000 I5.000 J0.000 F800.000"
        );
        let bad = [1.0, f64::NAN, 0.0, 0.0, 0.0, 0.0, 100.0];
        assert_eq!(post_fanuc_mill_impl(&bad, 1), Err(STATUS_FALLBACK));
    }

    #[test]
    fn formats_other_post_dialects() {
        let segs = [
            0.0, 1.0, 2.0, 20.0, 0.0, 0.0, 0.0, // RAPID
            1.0, 10.0, 5.0, -2.0, 0.0, 0.0, 600.4, // CUT
        ];
        let (siem, _) = post_segments_impl(&segs, 2, 1, 0, false).expect("siemens");
        assert_eq!(siem, "G0 X1.000 Y2.000 Z20.000\nG1 X10.000 Y5.000 Z-2.000 F600.400");

        let (hh, _) = post_segments_impl(&segs, 2, 2, 0, false).expect("heidenhain");
        assert_eq!(hh, "L X1.000 Y2.000 Z20.000 FMAX\nL X10.000 Y5.000 Z-2.000 F600");

        let (las, beam) = post_segments_impl(&segs, 2, 3, 800, true).expect("laser");
        assert!(!beam || las.contains("M03 S800"));
        assert!(beam);
        assert_eq!(las, "M05\nG00 X1.000 Y2.000\nM03 S800\nG01 X10.000 Y5.000 F600.400");
    }
}
