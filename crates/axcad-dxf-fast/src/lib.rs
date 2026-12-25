use std::collections::HashMap;
use std::f64::consts::PI;
use std::fmt::Write as _;
use std::slice;

const MAX_FILE_BYTES: usize = 50 * 1024 * 1024;
const MAX_POINTS: usize = 1_000_000;
const MAX_LAYER_CHARS: usize = 255;
const MAX_TEXT_CHARS: usize = 10_000;
const MAX_BLOCKS: usize = 500;
const MAX_BLOCK_DEPTH: usize = 16;
const MAX_EXPANDED: usize = 50_000;
const FLATTEN_MM: f64 = 0.01;
const RENDER_FORMAT: u32 = 12;
const BINARY_SIGNATURE: &[u8] = b"AutoCAD Binary DXF\r\n\x1a\x00";

const STATUS_OK: i32 = 0;
const STATUS_FALLBACK: i32 = 1;
const STATUS_ERROR: i32 = 2;

#[derive(Debug)]
enum ParseErr {
    Fallback,
    Invalid,
}

#[derive(Clone)]
struct LayerInfo {
    name: String,
    aci: i32,
    true_color: Option<u32>,
    linetype: String,
    lwt: i32,
    plot: bool,
    flags: i32,
}

impl LayerInfo {
    fn color_hex(&self) -> Option<String> {
        if let Some(tc) = self.true_color {
            return Some(format!("#{:06x}", tc & 0x00FF_FFFF));
        }
        aci_to_hex(self.aci.abs())
    }
}

fn aci_to_hex(aci: i32) -> Option<String> {
    let hex = match aci {
        1 => "#ff0000",
        2 => "#ffff00",
        3 => "#00ff00",
        4 => "#00ffff",
        5 => "#0000ff",
        6 => "#ff00ff",
        7 => return None,
        8 => "#808080",
        9 => "#c0c0c0",
        _ => return None, // Non-standard ACI falls back only if needed; handled conservatively
    };
    Some(hex.to_string())
}

fn unit_scale(insunits: i32) -> Result<f64, ParseErr> {
    let s = match insunits {
        0 => 1.0,    // Unitless
        1 => 25.4,   // Inches
        2 => 304.8,  // Feet
        3 => 1_609_344.0,
        4 => 1.0,    // Millimeters
        5 => 10.0,   // Centimeters
        6 => 1000.0, // Meters
        7 => 1_000_000.0,
        8 => 0.000_025_4,
        9 => 0.025_4,
        10 => 914.4,
        11 => 1e-7,
        12 => 1e-6,
        13 => 0.001,
        14 => 100.0,
        15 => 10_000.0,
        16 => 100_000.0,
        17 => 1e12,
        18 => 1.495_978_707e14,
        19 => 9.460_730_472_580_8e18,
        20 => 3.085_677_581_491_367e19,
        _ => return Err(ParseErr::Fallback),
    };
    Ok(s)
}

#[inline]
fn round6(v: f64) -> Result<f64, ParseErr> {
    if !v.is_finite() {
        return Err(ParseErr::Invalid);
    }
    let r = (v * 1_000_000.0).round() / 1_000_000.0;
    if r == 0.0 { Ok(0.0) } else { Ok(r) }
}

#[inline]
fn push_json_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[inline]
fn push_f64(out: &mut String, v: f64) {
    if v == 0.0 {
        out.push('0');
    } else if v.fract() == 0.0 && v.abs() < 1e15 {
        let _ = write!(out, "{:.1}", v);
    } else {
        let _ = write!(out, "{}", v);
    }
}

#[inline]
fn push_pt(out: &mut String, x: f64, y: f64) {
    out.push('[');
    push_f64(out, x);
    out.push(',');
    push_f64(out, y);
    out.push(']');
}

struct Extents {
    has: bool,
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
}

impl Extents {
    fn new() -> Self {
        Self {
            has: false,
            min_x: f64::INFINITY,
            min_y: f64::INFINITY,
            max_x: f64::NEG_INFINITY,
            max_y: f64::NEG_INFINITY,
        }
    }

    #[inline]
    fn add(&mut self, x: f64, y: f64) {
        if !self.has {
            self.has = true;
            self.min_x = x;
            self.max_x = x;
            self.min_y = y;
            self.max_y = y;
        } else {
            if x < self.min_x {
                self.min_x = x;
            }
            if x > self.max_x {
                self.max_x = x;
            }
            if y < self.min_y {
                self.min_y = y;
            }
            if y > self.max_y {
                self.max_y = y;
            }
        }
    }
}

struct PairIter<'a> {
    lines: std::str::Lines<'a>,
}

impl<'a> PairIter<'a> {
    fn new(text: &'a str) -> Self {
        Self { lines: text.lines() }
    }

    #[inline]
    fn next_pair(&mut self) -> Result<Option<(i32, &'a str)>, ParseErr> {
        let code_line = match self.lines.next() {
            Some(l) => l.trim(),
            None => return Ok(None),
        };
        if code_line.is_empty() {
            return Ok(None);
        }
        let code: i32 = code_line.parse().map_err(|_| ParseErr::Fallback)?;
        let val_line = self.lines.next().ok_or(ParseErr::Fallback)?;
        let val = val_line.trim_end_matches('\r');
        Ok(Some((code, val)))
    }
}

fn arc_segments(radius: f64, sweep_rad: f64, step: f64, cap: usize) -> Result<usize, ParseErr> {
    let r = radius.abs();
    if !r.is_finite() || !sweep_rad.is_finite() {
        return Err(ParseErr::Invalid);
    }
    if r <= 0.0 || sweep_rad.abs() <= 1e-12 {
        return Ok(1);
    }
    let ratio = (1.0 - (step / r)).clamp(-1.0, 1.0);
    let max_dtheta = (2.0 * ratio.acos()).max(1e-4);
    let segs = (sweep_rad.abs() / max_dtheta).ceil() as usize;
    let segs = segs.clamp(8, cap.max(8));
    Ok(segs)
}

#[inline]
fn lineweight_mm(v: i32) -> Option<f64> {
    if v > 0 {
        Some((v as f64) / 100.0)
    } else {
        None
    }
}

#[derive(Clone, Default)]
struct EntityBuf {
    kind: String,
    handle: String,
    layer: String,
    aci: i32,
    has_aci: bool,
    true_color: Option<u32>,
    linetype: String,
    lw: i32,
    has_lw: bool,
    ltscale: f64,
    has_ltscale: bool,
    paperspace: i32,
    // Geometry
    x1: f64,
    y1: f64,
    z1: f64,
    x2: f64,
    y2: f64,
    z2: f64,
    x3: f64,
    y3: f64,
    x4: f64,
    y4: f64,
    has_p4: bool,
    radius: f64,
    ratio: f64,
    start_angle: f64,
    end_angle: f64,
    ext_z: f64,
    has_ext: bool,
    // TEXT
    text_val: String,
    text_height: f64,
    text_rot: f64,
    halign: i32,
    valign: i32,
    // LWPOLYLINE
    lw_flags: i32,
    const_width: f64,
    pts: Vec<(f64, f64, f64)>, // x, y, bulge
    cur_x: f64,
    cur_y: f64,
    has_cur_pt: bool,
    // INSERT
    block_name: String,
    xscale: f64,
    yscale: f64,
    rotation: f64,
    row_count: i32,
    col_count: i32,
    attribs_follow: i32,
}

impl EntityBuf {
    fn reset(&mut self, kind: &str) {
        self.kind.clear();
        self.kind.push_str(kind);
        self.handle.clear();
        self.layer.clear();
        self.layer.push('0');
        self.aci = 256;
        self.has_aci = false;
        self.true_color = None;
        self.linetype.clear();
        self.linetype.push_str("BYLAYER");
        self.lw = -1;
        self.has_lw = false;
        self.ltscale = 1.0;
        self.has_ltscale = false;
        self.paperspace = 0;
        self.x1 = 0.0;
        self.y1 = 0.0;
        self.z1 = 0.0;
        self.x2 = 0.0;
        self.y2 = 0.0;
        self.z2 = 0.0;
        self.x3 = 0.0;
        self.y3 = 0.0;
        self.x4 = 0.0;
        self.y4 = 0.0;
        self.has_p4 = false;
        self.radius = 0.0;
        self.ratio = 1.0;
        self.start_angle = 0.0;
        self.end_angle = 0.0;
        self.ext_z = 1.0;
        self.has_ext = false;
        self.text_val.clear();
        self.text_height = 0.0;
        self.text_rot = 0.0;
        self.halign = 0;
        self.valign = 0;
        self.lw_flags = 0;
        self.const_width = 0.0;
        self.pts.clear();
        self.cur_x = 0.0;
        self.cur_y = 0.0;
        self.has_cur_pt = false;
        self.block_name.clear();
        self.xscale = 1.0;
        self.yscale = 1.0;
        self.rotation = 0.0;
        self.row_count = 1;
        self.col_count = 1;
        self.attribs_follow = 0;
    }

    fn flush_lw_pt(&mut self) {
        if self.has_cur_pt {
            self.pts.push((self.cur_x, self.cur_y, 0.0));
            self.has_cur_pt = false;
        }
    }
}

struct BlockDef {
    entities: Vec<EntityBuf>,
}

struct InsertCtx {
    handle: String,
    layer: String,
    aci: i32,
    true_color: Option<u32>,
    linetype: String,
    geom_json: String,
    is_first: bool,
}

#[derive(Clone, Copy)]
struct Transform2D {
    tx: f64,
    ty: f64,
    s: f64,
    rot_deg: f64,
    cos_r: f64,
    sin_r: f64,
}

impl Transform2D {
    fn from_insert(tx: f64, ty: f64, sx: f64, sy: f64, rot_deg: f64) -> Result<Self, ParseErr> {
        if !sx.is_finite() || !sy.is_finite() || !rot_deg.is_finite() {
            return Err(ParseErr::Fallback);
        }
        if sx <= 0.0 || (sx - sy).abs() > 1e-6 {
            return Err(ParseErr::Fallback);
        }
        let rad = rot_deg.to_radians();
        Ok(Self {
            tx,
            ty,
            s: sx,
            rot_deg,
            cos_r: rad.cos(),
            sin_r: rad.sin(),
        })
    }

    fn apply_pt(&self, x: f64, y: f64) -> (f64, f64) {
        let rx = x * self.cos_r - y * self.sin_r;
        let ry = x * self.sin_r + y * self.cos_r;
        (self.tx + self.s * rx, self.ty + self.s * ry)
    }

    fn apply_vec(&self, x: f64, y: f64) -> (f64, f64) {
        let rx = x * self.cos_r - y * self.sin_r;
        let ry = x * self.sin_r + y * self.cos_r;
        (self.s * rx, self.s * ry)
    }

    fn compose(&self, child: &Transform2D) -> Transform2D {
        let (tx, ty) = self.apply_pt(child.tx, child.ty);
        let rot_deg = self.rot_deg + child.rot_deg;
        let rad = rot_deg.to_radians();
        Transform2D {
            tx,
            ty,
            s: self.s * child.s,
            rot_deg,
            cos_r: rad.cos(),
            sin_r: rad.sin(),
        }
    }

    fn transform_entity(&self, src: &EntityBuf, parent_layer: &str, parent_handle: &str, parent_aci: i32, parent_tc: Option<u32>) -> EntityBuf {
        let mut e = src.clone();
        e.handle.clear();
        e.handle.push_str(parent_handle);
        if e.layer == "0" {
            e.layer.clear();
            e.layer.push_str(parent_layer);
        }
        if e.has_aci && e.aci == 0 {
            e.aci = parent_aci;
            e.true_color = parent_tc;
        }
        match e.kind.as_str() {
            "LINE" => {
                let (x1, y1) = self.apply_pt(e.x1, e.y1);
                let (x2, y2) = self.apply_pt(e.x2, e.y2);
                e.x1 = x1;
                e.y1 = y1;
                e.x2 = x2;
                e.y2 = y2;
            }
            "POINT" => {
                let (x1, y1) = self.apply_pt(e.x1, e.y1);
                e.x1 = x1;
                e.y1 = y1;
            }
            "CIRCLE" => {
                let (x1, y1) = self.apply_pt(e.x1, e.y1);
                e.x1 = x1;
                e.y1 = y1;
                e.radius *= self.s;
            }
            "ARC" => {
                let (x1, y1) = self.apply_pt(e.x1, e.y1);
                e.x1 = x1;
                e.y1 = y1;
                e.radius *= self.s;
                e.start_angle += self.rot_deg;
                e.end_angle += self.rot_deg;
            }
            "LWPOLYLINE" => {
                for pt in &mut e.pts {
                    let (nx, ny) = self.apply_pt(pt.0, pt.1);
                    pt.0 = nx;
                    pt.1 = ny;
                }
                e.const_width *= self.s;
            }
            "ELLIPSE" => {
                let (cx, cy) = self.apply_pt(e.x1, e.y1);
                let (mx, my) = self.apply_vec(e.x2, e.y2);
                e.x1 = cx;
                e.y1 = cy;
                e.x2 = mx;
                e.y2 = my;
            }
            "TEXT" => {
                let (ix, iy) = self.apply_pt(e.x1, e.y1);
                e.x1 = ix;
                e.y1 = iy;
                e.text_height *= self.s;
                e.text_rot += self.rot_deg;
            }
            "SOLID" | "TRACE" => {
                let (x1, y1) = self.apply_pt(e.x1, e.y1);
                let (x2, y2) = self.apply_pt(e.x2, e.y2);
                let (x3, y3) = self.apply_pt(e.x3, e.y3);
                e.x1 = x1;
                e.y1 = y1;
                e.x2 = x2;
                e.y2 = y2;
                e.x3 = x3;
                e.y3 = y3;
                if e.has_p4 {
                    let (x4, y4) = self.apply_pt(e.x4, e.y4);
                    e.x4 = x4;
                    e.y4 = y4;
                }
            }
            _ => {}
        }
        e
    }
}

fn apply_entity_pair(ebuf: &mut EntityBuf, c: i32, v: &str, vt: &str) -> Result<(), ParseErr> {
    match c {
        1001 | 102 => return Err(ParseErr::Fallback), // XDATA or reactors/xdict
        1 => {
            if ebuf.kind == "TEXT" {
                ebuf.text_val.clear();
                ebuf.text_val.push_str(v);
            }
        }
        2 => {
            if ebuf.kind == "INSERT" {
                ebuf.block_name.clear();
                ebuf.block_name.push_str(vt);
            }
        }
        5 => {
            ebuf.handle.clear();
            ebuf.handle.push_str(vt);
        }
        6 => {
            ebuf.linetype.clear();
            ebuf.linetype.push_str(vt);
        }
        8 => {
            ebuf.layer.clear();
            ebuf.layer.push_str(vt);
        }
        48 => {
            ebuf.ltscale = parse_float(vt)?;
            ebuf.has_ltscale = true;
        }
        62 => {
            ebuf.aci = parse_int(vt)?;
            ebuf.has_aci = true;
        }
        66 => {
            if ebuf.kind == "INSERT" {
                ebuf.attribs_follow = parse_int(vt)?;
            }
        }
        67 => {
            ebuf.paperspace = parse_int(vt)?;
        }
        72 => {
            if ebuf.kind == "TEXT" {
                ebuf.halign = parse_int(vt)?;
            }
        }
        73 => {
            if ebuf.kind == "TEXT" {
                ebuf.valign = parse_int(vt)?;
            }
        }
        370 => {
            ebuf.lw = parse_int(vt)?;
            ebuf.has_lw = true;
        }
        420 => {
            ebuf.true_color = Some(parse_int(vt)? as u32);
        }
        230 => {
            ebuf.ext_z = parse_float(vt)?;
            ebuf.has_ext = true;
        }
        210 | 220 => {
            let ev = parse_float(vt)?;
            if ev.abs() > 1e-6 {
                return Err(ParseErr::Fallback);
            }
        }
        10 => {
            if ebuf.kind == "LWPOLYLINE" {
                ebuf.flush_lw_pt();
                ebuf.cur_x = parse_float(vt)?;
                ebuf.cur_y = 0.0;
                ebuf.has_cur_pt = true;
            } else {
                ebuf.x1 = parse_float(vt)?;
            }
        }
        20 => {
            if ebuf.kind == "LWPOLYLINE" {
                ebuf.cur_y = parse_float(vt)?;
            } else {
                ebuf.y1 = parse_float(vt)?;
            }
        }
        30 => {
            ebuf.z1 = parse_float(vt)?;
        }
        11 => ebuf.x2 = parse_float(vt)?,
        21 => ebuf.y2 = parse_float(vt)?,
        31 => ebuf.z2 = parse_float(vt)?,
        12 => ebuf.x3 = parse_float(vt)?,
        22 => ebuf.y3 = parse_float(vt)?,
        13 => {
            ebuf.x4 = parse_float(vt)?;
            ebuf.has_p4 = true;
        }
        23 => {
            ebuf.y4 = parse_float(vt)?;
            ebuf.has_p4 = true;
        }
        40 => match ebuf.kind.as_str() {
            "LWPOLYLINE" => return Err(ParseErr::Fallback),
            "TEXT" => ebuf.text_height = parse_float(vt)?,
            "ELLIPSE" => ebuf.ratio = parse_float(vt)?,
            _ => ebuf.radius = parse_float(vt)?,
        },
        41 => match ebuf.kind.as_str() {
            "LWPOLYLINE" => return Err(ParseErr::Fallback),
            "ELLIPSE" => ebuf.start_angle = parse_float(vt)?,
            "INSERT" => ebuf.xscale = parse_float(vt)?,
            _ => {}
        },
        42 => match ebuf.kind.as_str() {
            "LWPOLYLINE" => {
                let b = parse_float(vt)?;
                if ebuf.has_cur_pt {
                    ebuf.pts.push((ebuf.cur_x, ebuf.cur_y, b));
                    ebuf.has_cur_pt = false;
                }
            }
            "ELLIPSE" => ebuf.end_angle = parse_float(vt)?,
            "INSERT" => ebuf.yscale = parse_float(vt)?,
            _ => {}
        },
        43 => {
            if ebuf.kind == "LWPOLYLINE" {
                ebuf.const_width = parse_float(vt)?;
            }
        }
        50 => match ebuf.kind.as_str() {
            "TEXT" => ebuf.text_rot = parse_float(vt)?,
            "INSERT" => ebuf.rotation = parse_float(vt)?,
            _ => ebuf.start_angle = parse_float(vt)?,
        },
        51 => ebuf.end_angle = parse_float(vt)?,
        70 => match ebuf.kind.as_str() {
            "LWPOLYLINE" => ebuf.lw_flags = parse_int(vt)?,
            "INSERT" => ebuf.col_count = parse_int(vt)?,
            _ => {}
        },
        71 => {
            if ebuf.kind == "INSERT" {
                ebuf.row_count = parse_int(vt)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn parse_float(s: &str) -> Result<f64, ParseErr> {
    let v: f64 = s.trim().parse().map_err(|_| ParseErr::Fallback)?;
    if !v.is_finite() {
        return Err(ParseErr::Invalid);
    }
    Ok(v)
}

fn parse_int(s: &str) -> Result<i32, ParseErr> {
    s.trim().parse().map_err(|_| ParseErr::Fallback)
}

fn emit_entity(
    e: &EntityBuf,
    scale: f64,
    step: f64,
    layer_colors: &HashMap<String, Option<String>>,
    ext: &mut Extents,
    total_pts: &mut usize,
    out: &mut String,
    first: &mut bool,
    insert_ctx: Option<&mut InsertCtx>,
) -> Result<(), ParseErr> {
    let emit_geom = insert_ctx.is_none();
    if e.handle.is_empty() {
        return Err(ParseErr::Fallback);
    }
    if e.paperspace != 0 {
        return Err(ParseErr::Fallback);
    }
    if e.has_ext && (e.ext_z - 1.0).abs() > 1e-6 {
        return Err(ParseErr::Fallback);
    }
    if e.layer.len() > MAX_LAYER_CHARS {
        return Err(ParseErr::Invalid);
    }
    let aci = if e.has_aci { e.aci } else { 256 };
    let color: Option<String> = if let Some(tc) = e.true_color {
        Some(format!("#{:06x}", tc & 0x00FF_FFFF))
    } else if aci == 0 || aci == 256 {
        layer_colors.get(&e.layer).cloned().flatten()
    } else if (1..=9).contains(&aci) {
        aci_to_hex(aci)
    } else {
        return Err(ParseErr::Fallback);
    };

    if !*first {
        out.push(',');
    }
    *first = false;

    out.push_str("{\"handle\":");
    push_json_str(out, &e.handle);
    out.push_str(",\"type\":");
    push_json_str(out, &e.kind);
    out.push_str(",\"layer\":");
    push_json_str(out, &e.layer);
    out.push_str(",\"color\":");
    match &color {
        Some(c) => push_json_str(out, c),
        None => out.push_str("null"),
    }
    if e.has_lw {
        if let Some(lw_mm) = lineweight_mm(e.lw) {
            out.push_str(",\"lw\":");
            push_f64(out, lw_mm);
        }
    }

    match e.kind.as_str() {
        "LINE" => {
            let sx = round6(e.x1 * scale)?;
            let sy = round6(e.y1 * scale)?;
            let ex = round6(e.x2 * scale)?;
            let ey = round6(e.y2 * scale)?;
            *total_pts += 2;
            if *total_pts > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            ext.add(sx, sy);
            ext.add(ex, ey);
            out.push_str(",\"paths\":[[");
            push_pt(out, sx, sy);
            out.push(',');
            push_pt(out, ex, ey);
            out.push_str("]]");
            if emit_geom {
                out.push_str(",\"geom\":{\"type\":\"LINE\",\"start\":");
                push_pt(out, sx, sy);
                out.push_str(",\"end\":");
                push_pt(out, ex, ey);
                out.push('}');
            }
        }
        "POINT" => {
            let px = round6(e.x1 * scale)?;
            let py = round6(e.y1 * scale)?;
            *total_pts += 1;
            if *total_pts > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            ext.add(px, py);
            out.push_str(",\"paths\":[],\"point\":");
            push_pt(out, px, py);
            if emit_geom {
                out.push_str(",\"geom\":{\"type\":\"POINT\",\"point\":");
                push_pt(out, px, py);
                out.push('}');
            }
        }
        "CIRCLE" => {
            let cx = e.x1;
            let cy = e.y1;
            let r = e.radius;
            let cap = MAX_POINTS.saturating_sub(*total_pts);
            let segs = arc_segments(r, 2.0 * PI, step, cap.min(1024))?;
            if *total_pts + segs + 1 > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            out.push_str(",\"paths\":[[");
            for i in 0..=segs {
                let theta = if i == segs {
                    0.0
                } else {
                    2.0 * PI * (i as f64) / (segs as f64)
                };
                let px = round6((cx + r * theta.cos()) * scale)?;
                let py = round6((cy + r * theta.sin()) * scale)?;
                if i > 0 {
                    out.push(',');
                }
                push_pt(out, px, py);
                ext.add(px, py);
            }
            *total_pts += segs + 1;
            out.push_str("]]");
            if emit_geom {
                let rcx = round6(cx * scale)?;
                let rcy = round6(cy * scale)?;
                let rr = round6(r * scale)?;
                out.push_str(",\"geom\":{\"type\":\"CIRCLE\",\"center\":");
                push_pt(out, rcx, rcy);
                out.push_str(",\"radius\":");
                push_f64(out, rr);
                out.push('}');
            }
        }
        "ARC" => {
            let cx = e.x1;
            let cy = e.y1;
            let r = e.radius;
            let a0 = e.start_angle.rem_euclid(360.0);
            let mut a1 = e.end_angle.rem_euclid(360.0);
            if a1 <= a0 {
                a1 += 360.0;
            }
            let r0 = a0.to_radians();
            let sweep = (a1 - a0).to_radians();
            let cap = MAX_POINTS.saturating_sub(*total_pts);
            let segs = arc_segments(r, sweep, step, cap.min(1024))?;
            if *total_pts + segs + 1 > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            out.push_str(",\"paths\":[[");
            for i in 0..=segs {
                let theta = r0 + sweep * (i as f64) / (segs as f64);
                let px = round6((cx + r * theta.cos()) * scale)?;
                let py = round6((cy + r * theta.sin()) * scale)?;
                if i > 0 {
                    out.push(',');
                }
                push_pt(out, px, py);
                ext.add(px, py);
            }
            *total_pts += segs + 1;
            out.push_str("]]");
            if emit_geom {
                let rcx = round6(cx * scale)?;
                let rcy = round6(cy * scale)?;
                let rr = round6(r * scale)?;
                out.push_str(",\"geom\":{\"type\":\"ARC\",\"center\":");
                push_pt(out, rcx, rcy);
                out.push_str(",\"radius\":");
                push_f64(out, rr);
                out.push_str(",\"start_angle\":");
                push_f64(out, round6(e.start_angle)?);
                out.push_str(",\"end_angle\":");
                push_f64(out, round6(e.end_angle)?);
                out.push('}');
            }
        }
        "LWPOLYLINE" => {
            if e.const_width != 0.0 {
                return Err(ParseErr::Fallback);
            }
            let closed = (e.lw_flags & 1) != 0;
            let n = e.pts.len();
            out.push_str(",\"paths\":[[");
            let mut emitted = 0usize;
            if n > 0 {
                let seg_count = if closed { n } else { n.saturating_sub(1) };
                for i in 0..seg_count {
                    let (x0, y0, bulge) = e.pts[i];
                    let (x1, y1, _) = e.pts[(i + 1) % n];
                    if i == 0 {
                        let px = round6(x0 * scale)?;
                        let py = round6(y0 * scale)?;
                        push_pt(out, px, py);
                        ext.add(px, py);
                        emitted += 1;
                    }
                    if bulge.abs() < 1e-12 {
                        let px = round6(x1 * scale)?;
                        let py = round6(y1 * scale)?;
                        out.push(',');
                        push_pt(out, px, py);
                        ext.add(px, py);
                        emitted += 1;
                    } else {
                        let dx = x1 - x0;
                        let dy = y1 - y0;
                        let chord = (dx * dx + dy * dy).sqrt();
                        if chord > 1e-12 {
                            let theta = 4.0 * bulge.atan();
                            let r = (chord / (2.0 * (theta / 2.0).sin())).abs();
                            let cap = MAX_POINTS.saturating_sub(*total_pts + emitted);
                            let segs = arc_segments(r, theta, step, cap.min(256))?;
                            let d = (r * r - (chord * 0.5) * (chord * 0.5)).max(0.0).sqrt();
                            let mx = (x0 + x1) * 0.5;
                            let my = (y0 + y1) * 0.5;
                            let nx = -dy / chord;
                            let ny = dx / chord;
                            let sign = if bulge > 0.0 { 1.0 } else { -1.0 };
                            let side = if bulge.abs() > 1.0 { -sign } else { sign };
                            let cx = mx + side * nx * d;
                            let cy = my + side * ny * d;
                            let a0 = (y0 - cy).atan2(x0 - cx);
                            for s_i in 1..=segs {
                                let a = a0 + theta * (s_i as f64) / (segs as f64);
                                let px = round6((cx + r * a.cos()) * scale)?;
                                let py = round6((cy + r * a.sin()) * scale)?;
                                out.push(',');
                                push_pt(out, px, py);
                                ext.add(px, py);
                                emitted += 1;
                            }
                        }
                    }
                    if *total_pts + emitted > MAX_POINTS {
                        return Err(ParseErr::Invalid);
                    }
                }
                if n == 1 {
                    let px = round6(e.pts[0].0 * scale)?;
                    let py = round6(e.pts[0].1 * scale)?;
                    push_pt(out, px, py);
                    ext.add(px, py);
                    emitted += 1;
                }
            }
            *total_pts += emitted;
            out.push_str("]]");
            if emit_geom {
                out.push_str(",\"geom\":{\"type\":\"LWPOLYLINE\",\"points\":[");
                for (i, (x, y, b)) in e.pts.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push('[');
                    push_f64(out, round6(x * scale)?);
                    out.push(',');
                    push_f64(out, round6(y * scale)?);
                    out.push(',');
                    push_f64(out, round6(*b)?);
                    out.push(']');
                }
                out.push_str("],\"closed\":");
                out.push_str(if closed { "true" } else { "false" });
                out.push('}');
            }
        }
        "ELLIPSE" => {
            let cx = e.x1;
            let cy = e.y1;
            let mx = e.x2;
            let my = e.y2;
            let ratio = e.ratio;
            let major_len = (mx * mx + my * my).sqrt();
            if !major_len.is_finite() || major_len <= 1e-12 || !ratio.is_finite() || ratio <= 0.0 {
                return Err(ParseErr::Fallback);
            }
            let minx = -my * ratio;
            let miny = mx * ratio;
            let t0 = e.start_angle;
            let mut t1 = e.end_angle;
            if t1 <= t0 {
                t1 += 2.0 * PI;
            }
            let sweep = (t1 - t0).min(2.0 * PI);
            let max_r = major_len.max(major_len * ratio);
            let cap = MAX_POINTS.saturating_sub(*total_pts);
            let segs = arc_segments(max_r, sweep, step, cap.min(1024))?;
            if *total_pts + segs + 1 > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            out.push_str(",\"paths\":[[");
            for i in 0..=segs {
                let t = t0 + sweep * (i as f64) / (segs as f64);
                let ct = t.cos();
                let st = t.sin();
                let px = round6((cx + mx * ct + minx * st) * scale)?;
                let py = round6((cy + my * ct + miny * st) * scale)?;
                if i > 0 {
                    out.push(',');
                }
                push_pt(out, px, py);
                ext.add(px, py);
            }
            *total_pts += segs + 1;
            out.push_str("]]");
            if emit_geom {
                out.push_str(",\"geom\":{\"type\":\"ELLIPSE\",\"center\":");
                push_pt(out, round6(cx * scale)?, round6(cy * scale)?);
                out.push_str(",\"major\":");
                push_pt(out, round6(mx * scale)?, round6(my * scale)?);
                out.push_str(",\"ratio\":");
                push_f64(out, round6(ratio)?);
                out.push_str(",\"start_param\":");
                push_f64(out, round6(e.start_angle)?);
                out.push_str(",\"end_param\":");
                push_f64(out, round6(e.end_angle)?);
                out.push('}');
            }
        }
        "TEXT" => {
            if e.halign != 0 || e.valign != 0 || e.text_val.chars().count() > MAX_TEXT_CHARS {
                return Err(ParseErr::Fallback);
            }
            let ix = round6(e.x1 * scale)?;
            let iy = round6(e.y1 * scale)?;
            let h = round6(e.text_height * scale)?;
            let rot = round6(e.text_rot)?;
            *total_pts += 1;
            if *total_pts > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            ext.add(ix, iy);
            out.push_str(",\"paths\":[],\"text\":{\"insert\":");
            push_pt(out, ix, iy);
            out.push_str(",\"value\":");
            push_json_str(out, &e.text_val);
            out.push_str(",\"height\":");
            push_f64(out, h);
            out.push_str(",\"rotation\":");
            push_f64(out, rot);
            out.push('}');
            if emit_geom {
                out.push_str(",\"geom\":{\"type\":\"TEXT\",\"insert\":");
                push_pt(out, ix, iy);
                out.push_str(",\"value\":");
                push_json_str(out, &e.text_val);
                out.push_str(",\"height\":");
                push_f64(out, h);
                out.push_str(",\"rotation\":");
                push_f64(out, rot);
                out.push('}');
            }
        }
        "SOLID" | "TRACE" => {
            // DXF SOLID/TRACE stores corners as p0, p1, p2, p3 in bowtie order (p0-p1-p3-p2)
            let p0 = (round6(e.x1 * scale)?, round6(e.y1 * scale)?);
            let p1 = (round6(e.x2 * scale)?, round6(e.y2 * scale)?);
            let p2 = (round6(e.x3 * scale)?, round6(e.y3 * scale)?);
            let p3 = if e.has_p4 {
                (round6(e.x4 * scale)?, round6(e.y4 * scale)?)
            } else {
                p2
            };
            let pts = [p0, p1, p3, p2, p0];
            *total_pts += pts.len();
            if *total_pts > MAX_POINTS {
                return Err(ParseErr::Invalid);
            }
            out.push_str(",\"paths\":[[");
            for (i, (px, py)) in pts.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_pt(out, *px, *py);
                ext.add(*px, *py);
            }
            out.push_str("]],\"fill\":true");
        }
        _ => return Err(ParseErr::Fallback),
    }

    if let Some(ctx) = insert_ctx {
        if ctx.is_first {
            out.push_str(",\"geom\":");
            out.push_str(&ctx.geom_json);
            out.push_str(",\"aci\":");
            let _ = write!(out, "{}", ctx.aci);
            out.push_str(",\"linetype\":");
            push_json_str(out, &ctx.linetype);
            ctx.is_first = false;
        }
    } else {
        out.push_str(",\"aci\":");
        let _ = write!(out, "{}", aci);
        out.push_str(",\"linetype\":");
        push_json_str(out, &e.linetype);
        if e.has_ltscale && (e.ltscale - 1.0).abs() > 1e-12 {
            out.push_str(",\"lts\":");
            push_f64(out, round6(e.ltscale)?);
        }
    }
    out.push('}');
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn expand_insert(
    ins: &EntityBuf,
    tf: &Transform2D,
    depth: usize,
    blocks: &HashMap<String, BlockDef>,
    scale: f64,
    step: f64,
    layer_colors: &HashMap<String, Option<String>>,
    ext: &mut Extents,
    total_pts: &mut usize,
    entity_count: &mut usize,
    expanded_count: &mut usize,
    out: &mut String,
    first: &mut bool,
    ctx: &mut InsertCtx,
) -> Result<(), ParseErr> {
    if depth > MAX_BLOCK_DEPTH {
        return Err(ParseErr::Invalid);
    }
    if ins.row_count > 1 || ins.col_count > 1 || ins.attribs_follow != 0 {
        return Err(ParseErr::Fallback);
    }
    if ins.paperspace != 0 || (ins.has_ext && (ins.ext_z - 1.0).abs() > 1e-6) {
        return Err(ParseErr::Fallback);
    }
    let blk = blocks.get(&ins.block_name).ok_or(ParseErr::Fallback)?;
    let ins_layer = if ins.layer == "0" {
        ctx.layer.clone()
    } else {
        ins.layer.clone()
    };
    let ins_aci = if ins.has_aci && ins.aci != 0 {
        ins.aci
    } else if ins.has_aci && ins.aci == 0 {
        ctx.aci
    } else {
        256
    };
    let ins_tc = ins.true_color.or(ctx.true_color);
    for child in &blk.entities {
        *expanded_count += 1;
        if *expanded_count > MAX_EXPANDED {
            return Err(ParseErr::Invalid);
        }
        if child.kind == "INSERT" {
            let child_tf = Transform2D::from_insert(
                child.x1,
                child.y1,
                child.xscale,
                child.yscale,
                child.rotation,
            )?;
            let next_tf = tf.compose(&child_tf);
            expand_insert(
                child,
                &next_tf,
                depth + 1,
                blocks,
                scale,
                step,
                layer_colors,
                ext,
                total_pts,
                entity_count,
                expanded_count,
                out,
                first,
                ctx,
            )?;
        } else {
            let xformed = tf.transform_entity(child, &ins_layer, &ctx.handle, ins_aci, ins_tc);
            emit_entity(
                &xformed,
                scale,
                step,
                layer_colors,
                ext,
                total_pts,
                out,
                first,
                Some(ctx),
            )?;
            *entity_count += 1;
        }
    }
    Ok(())
}

fn parse_dxf_impl(data: &[u8]) -> Result<String, ParseErr> {
    if data.is_empty() || data.len() > MAX_FILE_BYTES {
        return Err(ParseErr::Invalid);
    }
    if data.starts_with(BINARY_SIGNATURE) || data.contains(&0) {
        return Err(ParseErr::Fallback);
    }
    let text = std::str::from_utf8(data).map_err(|_| ParseErr::Fallback)?;
    let mut it = PairIter::new(text);

    // Header state
    let mut insunits: i32 = 0;
    let mut clayer = String::from("0");
    let mut ltscale: f64 = 1.0;
    let mut limmin = (0.0f64, 0.0f64);
    let mut limmax = (0.0f64, 0.0f64);
    let mut layers: Vec<LayerInfo> = Vec::new();
    let mut layer_colors: HashMap<String, Option<String>> = HashMap::new();
    let mut linetypes: Vec<String> = Vec::new();

    // Entities output buffer (built after HEADER/TABLES)
    let mut entities_json = String::with_capacity(data.len() * 2);
    let mut entities_first = true;
    let mut entity_count: usize = 0;
    let mut expanded_count: usize = 0;
    let mut blocks: HashMap<String, BlockDef> = HashMap::new();
    let mut total_pts: usize = 0;
    let mut ext = Extents::new();
    let mut scale: f64 = 1.0;
    let mut step: f64 = FLATTEN_MM;
    let mut scale_ready = false;

    let mut ebuf = EntityBuf::default();
    let mut in_entity = false;

    while let Some((code, val)) = it.next_pair()? {
        if code == 999 {
            continue;
        }
        if code == 0 && val.trim() == "EOF" {
            break;
        }
        if code == 0 && val.trim() == "SECTION" {
            let (nc, nv) = it.next_pair()?.ok_or(ParseErr::Fallback)?;
            if nc != 2 {
                return Err(ParseErr::Fallback);
            }
            let sec = nv.trim();
            match sec {
                "HEADER" => {
                    let mut cur_var = String::new();
                    while let Some((c, v)) = it.next_pair()? {
                        if c == 0 && v.trim() == "ENDSEC" {
                            break;
                        }
                        if c == 9 {
                            cur_var.clear();
                            cur_var.push_str(v.trim());
                            if cur_var == "$CUSTOMPROPERTYTAG" {
                                return Err(ParseErr::Fallback);
                            }
                        } else if cur_var == "$INSUNITS" && c == 70 {
                            insunits = parse_int(v)?;
                        } else if cur_var == "$CLAYER" && c == 8 {
                            clayer = v.trim().to_string();
                        } else if cur_var == "$LTSCALE" && c == 40 {
                            ltscale = parse_float(v)?;
                        } else if cur_var == "$LIMMIN" {
                            if c == 10 {
                                limmin.0 = parse_float(v)?;
                            } else if c == 20 {
                                limmin.1 = parse_float(v)?;
                            }
                        } else if cur_var == "$LIMMAX" {
                            if c == 10 {
                                limmax.0 = parse_float(v)?;
                            } else if c == 20 {
                                limmax.1 = parse_float(v)?;
                            }
                        }
                    }
                }
                "TABLES" => {
                    let mut cur_table = String::new();
                    let mut cur_layer: Option<LayerInfo> = None;
                    let mut cur_lt: Option<String> = None;
                    while let Some((c, v)) = it.next_pair()? {
                        let vt = v.trim();
                        if c == 0 && vt == "ENDSEC" {
                            break;
                        }
                        if c == 0 && vt == "TABLE" {
                            let (tc, tv) = it.next_pair()?.ok_or(ParseErr::Fallback)?;
                            if tc == 2 {
                                cur_table = tv.trim().to_string();
                            }
                            continue;
                        }
                        if c == 0 && vt == "ENDTAB" {
                            if let Some(li) = cur_layer.take() {
                                layer_colors.insert(li.name.clone(), li.color_hex());
                                layers.push(li);
                            }
                            if let Some(lt) = cur_lt.take() {
                                linetypes.push(lt);
                            }
                            cur_table.clear();
                            continue;
                        }
                        if cur_table == "LAYER" {
                            if c == 0 && vt == "LAYER" {
                                if let Some(li) = cur_layer.take() {
                                    layer_colors.insert(li.name.clone(), li.color_hex());
                                    layers.push(li);
                                }
                                cur_layer = Some(LayerInfo {
                                    name: String::new(),
                                    aci: 7,
                                    true_color: None,
                                    linetype: "Continuous".to_string(),
                                    lwt: -3,
                                    plot: true,
                                    flags: 0,
                                });
                            } else if let Some(li) = cur_layer.as_mut() {
                                match c {
                                    2 => li.name = vt.to_string(),
                                    6 => li.linetype = vt.to_string(),
                                    62 => li.aci = parse_int(vt)?,
                                    290 => li.plot = parse_int(vt)? != 0,
                                    420 => li.true_color = Some(parse_int(vt)? as u32),
                                    370 => li.lwt = parse_int(vt)?,
                                    70 => li.flags = parse_int(vt)?,
                                    _ => {}
                                }
                            }
                        } else if cur_table == "LTYPE" {
                            if c == 0 && vt == "LTYPE" {
                                if let Some(lt) = cur_lt.take() {
                                    linetypes.push(lt);
                                }
                                cur_lt = Some(String::new());
                            } else if let Some(lt) = cur_lt.as_mut() {
                                if c == 2 {
                                    *lt = vt.to_string();
                                } else if c == 49 {
                                    // Complex/dashed linetype patterns fall back to ezdxf for exact dashes
                                    let dv = parse_float(vt)?;
                                    if dv != 0.0 {
                                        return Err(ParseErr::Fallback);
                                    }
                                }
                            }
                        }
                    }
                }
                "ENTITIES" => {
                    if !scale_ready {
                        scale = unit_scale(insunits)?;
                        step = FLATTEN_MM / scale;
                        scale_ready = true;
                        if !layer_colors.contains_key("0") {
                            layer_colors.insert("0".to_string(), None);
                            layers.push(LayerInfo {
                                name: "0".to_string(),
                                aci: 7,
                                true_color: None,
                                linetype: "Continuous".to_string(),
                                lwt: -3,
                                plot: true,
                                flags: 0,
                            });
                        }
                    }
                    while let Some((c, v)) = it.next_pair()? {
                        let vt = v.trim();
                        if c == 0 {
                            if in_entity {
                                if ebuf.kind == "LWPOLYLINE" {
                                    ebuf.flush_lw_pt();
                                }
                                if ebuf.kind == "INSERT" {
                                    if ebuf.handle.is_empty() {
                                        return Err(ParseErr::Fallback);
                                    }
                                    let tf = Transform2D::from_insert(
                                        ebuf.x1,
                                        ebuf.y1,
                                        ebuf.xscale,
                                        ebuf.yscale,
                                        ebuf.rotation,
                                    )?;
                                    let mut geom_json = String::with_capacity(128);
                                    geom_json.push_str("{\"type\":\"INSERT\",\"name\":");
                                    push_json_str(&mut geom_json, &ebuf.block_name);
                                    geom_json.push_str(",\"insert\":");
                                    push_pt(
                                        &mut geom_json,
                                        round6(ebuf.x1 * scale)?,
                                        round6(ebuf.y1 * scale)?,
                                    );
                                    geom_json.push_str(",\"xscale\":");
                                    push_f64(&mut geom_json, round6(ebuf.xscale)?);
                                    geom_json.push_str(",\"yscale\":");
                                    push_f64(&mut geom_json, round6(ebuf.yscale)?);
                                    geom_json.push_str(",\"rotation\":");
                                    push_f64(&mut geom_json, round6(ebuf.rotation)?);
                                    geom_json.push('}');
                                    let mut ctx = InsertCtx {
                                        handle: ebuf.handle.clone(),
                                        layer: ebuf.layer.clone(),
                                        aci: if ebuf.has_aci { ebuf.aci } else { 256 },
                                        true_color: ebuf.true_color,
                                        linetype: ebuf.linetype.clone(),
                                        geom_json,
                                        is_first: true,
                                    };
                                    expand_insert(
                                        &ebuf,
                                        &tf,
                                        1,
                                        &blocks,
                                        scale,
                                        step,
                                        &layer_colors,
                                        &mut ext,
                                        &mut total_pts,
                                        &mut entity_count,
                                        &mut expanded_count,
                                        &mut entities_json,
                                        &mut entities_first,
                                        &mut ctx,
                                    )?;
                                } else {
                                    emit_entity(
                                        &ebuf,
                                        scale,
                                        step,
                                        &layer_colors,
                                        &mut ext,
                                        &mut total_pts,
                                        &mut entities_json,
                                        &mut entities_first,
                                        None,
                                    )?;
                                    entity_count += 1;
                                }
                                in_entity = false;
                            }
                            if vt == "ENDSEC" {
                                break;
                            }
                            match vt {
                                "LINE" | "CIRCLE" | "ARC" | "POINT" | "LWPOLYLINE" | "ELLIPSE"
                                | "TEXT" | "SOLID" | "TRACE" | "INSERT" => {
                                    ebuf.reset(vt);
                                    in_entity = true;
                                }
                                _ => return Err(ParseErr::Fallback),
                            }
                        } else if in_entity {
                            apply_entity_pair(&mut ebuf, c, v, vt)?;
                        }
                    }
                }
                "BLOCKS" => {
                    let mut in_block = false;
                    let mut skip_block = false;
                    let mut blk_name = String::new();
                    let mut blk_flags: i32 = 0;
                    let mut blk_entities: Vec<EntityBuf> = Vec::new();
                    let mut blk_ebuf = EntityBuf::default();
                    let mut in_blk_entity = false;
                    while let Some((c, v)) = it.next_pair()? {
                        let vt = v.trim();
                        if c == 0 {
                            if in_blk_entity {
                                if blk_ebuf.kind == "LWPOLYLINE" {
                                    blk_ebuf.flush_lw_pt();
                                }
                                blk_entities.push(blk_ebuf.clone());
                                in_blk_entity = false;
                            }
                            if vt == "ENDSEC" {
                                break;
                            } else if vt == "BLOCK" {
                                in_block = true;
                                skip_block = false;
                                blk_name.clear();
                                blk_flags = 0;
                                blk_entities.clear();
                            } else if vt == "ENDBLK" {
                                if in_block && !skip_block && !blk_name.is_empty() {
                                    if (blk_flags & 28) != 0 || blk_name.starts_with("PB-") {
                                        return Err(ParseErr::Fallback);
                                    }
                                    if blocks.len() >= MAX_BLOCKS {
                                        return Err(ParseErr::Fallback);
                                    }
                                    blocks.insert(
                                        blk_name.clone(),
                                        BlockDef {
                                            entities: std::mem::take(&mut blk_entities),
                                        },
                                    );
                                }
                                in_block = false;
                                skip_block = false;
                            } else if in_block && !skip_block {
                                match vt {
                                    "LINE" | "CIRCLE" | "ARC" | "POINT" | "LWPOLYLINE"
                                    | "ELLIPSE" | "TEXT" | "SOLID" | "TRACE" | "INSERT" => {
                                        blk_ebuf.reset(vt);
                                        in_blk_entity = true;
                                    }
                                    _ => return Err(ParseErr::Fallback),
                                }
                            }
                        } else if in_blk_entity {
                            apply_entity_pair(&mut blk_ebuf, c, v, vt)?;
                        } else if in_block && !skip_block {
                            match c {
                                2 => {
                                    blk_name.clear();
                                    blk_name.push_str(vt);
                                    if blk_name.starts_with('*') {
                                        skip_block = true;
                                    }
                                }
                                70 => {
                                    blk_flags = parse_int(vt)?;
                                }
                                10 | 20 => {
                                    if parse_float(vt)?.abs() > 1e-6 {
                                        return Err(ParseErr::Fallback);
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
                "OBJECTS" | "CLASSES" => {
                    while let Some((c, v)) = it.next_pair()? {
                        let vt = v.trim();
                        if c == 0 && vt == "ENDSEC" {
                            break;
                        }
                        if sec == "OBJECTS" && c == 0 && vt == "XRECORD" {
                            return Err(ParseErr::Fallback);
                        }
                    }
                }
                _ => {
                    while let Some((c, v)) = it.next_pair()? {
                        if c == 0 && v.trim() == "ENDSEC" {
                            break;
                        }
                    }
                }
            }
        }
    }

    let mut out = String::with_capacity(entities_json.len() + 1024);
    out.push_str("{\"format\":");
    let _ = write!(out, "{}", RENDER_FORMAT);
    out.push_str(",\"units\":\"mm\",\"extents\":{\"min\":");
    if ext.has {
        push_pt(&mut out, ext.min_x, ext.min_y);
        out.push_str(",\"max\":");
        push_pt(&mut out, ext.max_x, ext.max_y);
    } else if limmax.0 > limmin.0 && limmax.1 > limmin.1 {
        push_pt(&mut out, limmin.0, limmin.1);
        out.push_str(",\"max\":");
        push_pt(&mut out, limmax.0, limmax.1);
    } else {
        out.push_str("[0,0],\"max\":[0,0]");
    }
    out.push_str("},\"layers\":[");
    for (i, li) in layers.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let off = li.aci < 0;
        let frozen = (li.flags & 1) != 0;
        let locked = (li.flags & 4) != 0;
        out.push_str("{\"name\":");
        push_json_str(&mut out, &li.name);
        out.push_str(",\"color\":");
        match li.color_hex() {
            Some(c) => push_json_str(&mut out, &c),
            None => out.push_str("null"),
        }
        out.push_str(",\"visible\":");
        out.push_str(if !off && !frozen { "true" } else { "false" });
        out.push_str(",\"locked\":");
        out.push_str(if locked { "true" } else { "false" });
        out.push_str(",\"aci\":");
        let _ = write!(out, "{}", li.aci.abs());
        out.push_str(",\"linetype\":");
        push_json_str(&mut out, &li.linetype);
        out.push_str(",\"lwt\":");
        let _ = write!(out, "{}", li.lwt);
        out.push_str(",\"plot\":");
        out.push_str(if li.plot { "true" } else { "false" });
        out.push_str(",\"frozen\":");
        out.push_str(if frozen { "true" } else { "false" });
        out.push_str(",\"off\":");
        out.push_str(if off { "true" } else { "false" });
        out.push_str(",\"description\":\"\"");
        if let Some(tc) = li.true_color {
            out.push_str(",\"tc\":");
            let _ = write!(out, "{}", tc);
        }
        out.push('}');
    }
    out.push_str("],\"current_layer\":");
    push_json_str(&mut out, &clayer);
    out.push_str(",\"drawing\":null,\"entities\":[");
    out.push_str(&entities_json);
    out.push_str("],\"sheets\":[],\"linetypes\":[");
    let lt_names: Vec<&str> = if linetypes.is_empty() {
        vec!["Continuous"]
    } else {
        linetypes.iter().take(200).map(|s| s.as_str()).collect()
    };
    for (i, n) in lt_names.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_json_str(&mut out, n);
    }
    out.push_str("],\"linetype_dash\":{");
    for (i, n) in lt_names.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_json_str(&mut out, n);
        out.push_str(":null");
    }
    let _ = ltscale;
    out.push_str("},\"blocks\":[],\"tables\":{\"linetypes\":[],\"textstyles\":[],\"dimstyles\":[],\"regapps\":[],\"layouts\":[],\"groups\":[]},\"object_ids\":{},\"dicts\":{},\"summary\":{\"entity_count\":");
    let _ = write!(out, "{}", entity_count);
    out.push_str(",\"layer_count\":");
    let _ = write!(out, "{}", layers.len());
    out.push_str(",\"block_count\":");
    let _ = write!(out, "{}", blocks.len());
    out.push_str(",\"paperspace_layouts\":0},\"warnings\":[");
    if insunits == 0 {
        out.push_str("\"UNITS_ASSUMED_MM\"");
    } else if (scale - 1.0).abs() > 1e-9 {
        let label = match insunits {
            1 => "in",
            2 => "ft",
            3 => "mi",
            5 => "cm",
            6 => "m",
            7 => "km",
            8 => "µin",
            9 => "mil",
            10 => "yd",
            11 => "Å",
            12 => "nm",
            13 => "µm",
            14 => "dm",
            15 => "dam",
            16 => "hm",
            17 => "Gm",
            18 => "au",
            19 => "ly",
            20 => "pc",
            _ => "unknown",
        };
        let _ = write!(out, "\"UNITS_CONVERTED:{}\"", label);
    }
    out.push_str("],\"parent_revision_id\":null}");
    Ok(out)
}

#[no_mangle]
pub unsafe extern "C" fn axcad_dxf_parse_to_json(
    ptr: *const u8,
    len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if ptr.is_null() || out_ptr.is_null() || out_len.is_null() {
        return STATUS_ERROR;
    }
    let data = slice::from_raw_parts(ptr, len);
    match parse_dxf_impl(data) {
        Ok(json) => {
            let mut bytes = json.into_bytes().into_boxed_slice();
            *out_len = bytes.len();
            *out_ptr = bytes.as_mut_ptr();
            std::mem::forget(bytes);
            STATUS_OK
        }
        Err(ParseErr::Fallback) => STATUS_FALLBACK,
        Err(ParseErr::Invalid) => STATUS_ERROR,
    }
}

#[no_mangle]
pub unsafe extern "C" fn axcad_dxf_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(slice::from_raw_parts_mut(ptr, len)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_entities() {
        let dxf = "\
0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n\
0\nSECTION\n2\nENTITIES\n\
0\nLINE\n5\nA1\n8\n0\n10\n0\n20\n0\n11\n10\n21\n20\n\
0\nCIRCLE\n5\nA2\n8\n0\n10\n5\n20\n5\n40\n2\n\
0\nTEXT\n5\nA3\n8\n0\n10\n1\n20\n2\n40\n3\n1\nHI\n\
0\nELLIPSE\n5\nA4\n8\n0\n10\n0\n20\n0\n11\n10\n21\n0\n40\n0.5\n41\n0\n42\n6.283185\n\
0\nSOLID\n5\nA5\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n12\n0\n22\n1\n13\n1\n23\n1\n\
0\nENDSEC\n0\nEOF\n";
        let out = parse_dxf_impl(dxf.as_bytes()).expect("should parse");
        assert!(out.contains("\"entity_count\":5"));
        assert!(out.contains("\"type\":\"LINE\""));
        assert!(out.contains("\"type\":\"CIRCLE\""));
        assert!(out.contains("\"type\":\"TEXT\""));
        assert!(out.contains("\"type\":\"ELLIPSE\""));
        assert!(out.contains("\"type\":\"SOLID\""));
        assert!(out.contains("\"fill\":true"));
        assert!(out.contains("\"visible\":true"));
    }

    #[test]
    fn falls_back_on_unsupported_entity() {
        let dxf = "\
0\nSECTION\n2\nENTITIES\n\
0\nMTEXT\n5\nA1\n8\n0\n10\n0\n20\n0\n40\n2.5\n1\nHI\n\
0\nENDSEC\n0\nEOF\n";
        assert!(matches!(parse_dxf_impl(dxf.as_bytes()), Err(ParseErr::Fallback)));
    }

    #[test]
    fn falls_back_on_missing_handle() {
        let dxf = "\
0\nSECTION\n2\nENTITIES\n\
0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n0\n\
0\nENDSEC\n0\nEOF\n";
        assert!(matches!(parse_dxf_impl(dxf.as_bytes()), Err(ParseErr::Fallback)));
    }

    #[test]
    fn expands_insert_and_nested_blocks() {
        let dxf = "\
0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n\
0\nSECTION\n2\nBLOCKS\n\
0\nBLOCK\n8\n0\n2\nLEAF\n70\n0\n10\n0\n20\n0\n\
0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n0\n\
0\nENDBLK\n\
0\nBLOCK\n8\n0\n2\nWRAP\n70\n0\n10\n0\n20\n0\n\
0\nINSERT\n8\n0\n2\nLEAF\n10\n5\n20\n0\n41\n1\n42\n1\n50\n90\n\
0\nCIRCLE\n8\n0\n10\n0\n20\n0\n40\n2\n\
0\nENDBLK\n\
0\nENDSEC\n\
0\nSECTION\n2\nENTITIES\n\
0\nINSERT\n5\nB1\n8\nARCH\n2\nWRAP\n10\n100\n20\n200\n41\n2\n42\n2\n50\n0\n\
0\nENDSEC\n0\nEOF\n";
        let out = parse_dxf_impl(dxf.as_bytes()).expect("should expand nested INSERT");
        assert!(out.contains("\"entity_count\":2"));
        assert!(out.contains("\"block_count\":2"));
        assert!(out.contains("\"handle\":\"B1\""));
        assert!(out.contains("\"layer\":\"ARCH\""));
        assert!(out.contains("\"type\":\"INSERT\",\"name\":\"WRAP\""));
        // LEAF line (0,0)-(10,0) rotated 90° -> (0,0)-(0,10), shifted (5,0) -> (5,0)-(5,10),
        // scaled 2x + shifted (100,200) -> (110,200)-(110,220)
        assert!(out.contains("[[110.0,200.0],[110.0,220.0]]"), "got: {out}");
    }

    #[test]
    fn falls_back_on_non_uniform_or_minsert() {
        let non_uni = "\
0\nSECTION\n2\nBLOCKS\n\
0\nBLOCK\n8\n0\n2\nB\n70\n0\n10\n0\n20\n0\n\
0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n\
0\nENDBLK\n0\nENDSEC\n\
0\nSECTION\n2\nENTITIES\n\
0\nINSERT\n5\nB1\n8\n0\n2\nB\n10\n0\n20\n0\n41\n2\n42\n1\n\
0\nENDSEC\n0\nEOF\n";
        assert!(matches!(parse_dxf_impl(non_uni.as_bytes()), Err(ParseErr::Fallback)));

        let minsert = "\
0\nSECTION\n2\nBLOCKS\n\
0\nBLOCK\n8\n0\n2\nB\n70\n0\n10\n0\n20\n0\n\
0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n\
0\nENDBLK\n0\nENDSEC\n\
0\nSECTION\n2\nENTITIES\n\
0\nINSERT\n5\nB1\n8\n0\n2\nB\n10\n0\n20\n0\n70\n2\n71\n2\n\
0\nENDSEC\n0\nEOF\n";
        assert!(matches!(parse_dxf_impl(minsert.as_bytes()), Err(ParseErr::Fallback)));
    }
}
