(function () {
  'use strict';

  let LOGICAL_W = 1400;
  let LOGICAL_H = 880;
  const DEFAULT_W = 1400;
  const DEFAULT_H = 880;
  const canvas = document.getElementById('board');
  const frame = canvas.parentElement;
  const ctx = canvas.getContext('2d');

  let objects = [];
  let undoStack = [];
  let redoStack = [];
  let current = null;
  let selected = [];
  let tool = 'select';
  let brushType = 'pencil';
  let strokeColor = '#2563eb';
  let strokeWidth = 3;
  let fillShape = false;
  let scale = 1;
  let drawing = false;
  let mode = null;
  let dragStart = null;
  let dragOrigin = null;
  let pendingSnapshot = null;
  let transformBox = null;
  let transformHandle = null;
  let transformCenter = null;
  let transformStartAngle = 0;
  let onChange = null;
  let eraserPos = null;
  let erased = false;
  let eraserMode = 'stroke';
  let lineStyle = 'straight';
  // 文字样式（新建文字时使用；选中文字时修改样式控件会同步更新）
  let textFont = 'Microsoft YaHei, 微软雅黑, sans-serif';
  let textSize = 28;
  let textColor = '#262522';
  const textEditor = document.getElementById('textEditor');
  let editing = null; // { obj, isNew, before }
  const measureCtx = document.createElement('canvas').getContext('2d');
  const eraserCursorEl = document.getElementById('eraserCursor');

  const HS = 9;
  const ROTATE_GAP = 34;

  let viewZoom = 1;
  const ZOOM_MIN = 0.25, ZOOM_MAX = 6;

  function resize() {
    const baseW = frame.getBoundingClientRect().width || frame.clientWidth || 1180;
    const cssW = baseW * viewZoom;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssW * (LOGICAL_H / LOGICAL_W) * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = (cssW * (LOGICAL_H / LOGICAL_W)) + 'px';
    scale = canvas.width / LOGICAL_W;
    render();
  }

  // 以鼠标位置为圆心缩放视图（Ctrl/⌘ + 滚轮），保持鼠标下的逻辑点不动
  function zoomAt(clientX, clientY, factor) {
    const r = canvas.getBoundingClientRect();
    const u = (clientX - r.left) / r.width;   // 鼠标在画布中的归一化位置 0..1
    const v = (clientY - r.top) / r.height;
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, viewZoom * factor));
    if (Math.abs(next - viewZoom) < 1e-4) return;
    viewZoom = next;
    resize();
    const r2 = canvas.getBoundingClientRect();
    // 让缩放后鼠标仍压在同一逻辑点上：调整 frame 滚动量补偿位移
    const dx = u * r2.width - (clientX - r2.left);
    const dy = v * r2.height - (clientY - r2.top);
    frame.scrollLeft += dx;
    frame.scrollTop += dy;
    updateEraserCursor();
  }

  // 扩充画布：按固定比例放大逻辑画布，并把全部对象平移到新画布中心，
  // 使原有内容在新画布中保持居中。
  const EXPAND_RATIO = 1.4;
  const MAX_CANVAS = 12000;
  function expandCanvas() {
    const oldW = LOGICAL_W, oldH = LOGICAL_H;
    if (oldW >= MAX_CANVAS || oldH >= MAX_CANVAS) return;
    let newW = Math.min(MAX_CANVAS, Math.round(oldW * EXPAND_RATIO / 40) * 40);
    let newH = Math.min(MAX_CANVAS, Math.round(oldH * EXPAND_RATIO / 40) * 40);
    const dx = (newW - oldW) / 2, dy = (newH - oldH) / 2;
    pushHistory();
    objects.forEach(o => {
      if (o.type === 'free') o.points.forEach(p => { p[0] += dx; p[1] += dy; });
      else { o.x += dx; o.y += dy; }
    });
    LOGICAL_W = newW;
    LOGICAL_H = newH;
    selected = [];
    current = null;
    resize();
    if (onChange) onChange('draw');
  }

  function normalize(o) {
    if (o.type !== 'shape') return o;
    return {
      ...o,
      x: Math.min(o.x, o.x + o.w),
      y: Math.min(o.y, o.y + o.h),
      w: Math.abs(o.w),
      h: Math.abs(o.h)
    };
  }

  function rotatePoint(pt, center, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const dx = pt[0] - center[0], dy = pt[1] - center[1];
    return [center[0] + dx * c - dy * s, center[1] + dx * s + dy * c];
  }

  function getBBox(o) {
    if (o.type === 'free') {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      o.points.forEach(p => {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
      if (!isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    if (o.type === 'text') {
      const m = measureText(o);
      const s = { x: o.x, y: o.y, w: m.w, h: m.h };
      const rot = o.rotation || 0;
      if (!rot) return s;
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      const ac = Math.abs(Math.cos(rot)), as = Math.abs(Math.sin(rot));
      const hw = (s.w / 2) * ac + (s.h / 2) * as;
      const hh = (s.w / 2) * as + (s.h / 2) * ac;
      return { x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 };
    }
    const s = normalize(o);
    const rot = o.rotation || 0;
    if (!rot) return { x: s.x, y: s.y, w: s.w, h: s.h };
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    const ac = Math.abs(Math.cos(rot)), as = Math.abs(Math.sin(rot));
    const hw = (s.w / 2) * ac + (s.h / 2) * as;
    const hh = (s.w / 2) * as + (s.h / 2) * ac;
    return { x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 };
  }

  function getSelectionBBox() {
    if (!selected.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    selected.forEach(o => {
      const b = getBBox(o);
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
    });
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  const TEXT_LINE_RATIO = 1.35;
  function textLines(o) {
    return String(o.text == null ? '' : o.text).split('\n');
  }
  function textFontString(o) {
    return (o.fontSize || 28) + 'px ' + (o.fontFamily || 'sans-serif');
  }
  function measureText(o) {
    const lines = textLines(o);
    measureCtx.font = textFontString(o);
    let w = 0;
    lines.forEach(line => { w = Math.max(w, measureCtx.measureText(line || ' ').width); });
    const lineH = (o.fontSize || 28) * TEXT_LINE_RATIO;
    return { w: Math.max(8, Math.ceil(w)), h: Math.max(lineH, Math.ceil(lines.length * lineH)) };
  }

  function drawText(c, o) {
    const m = measureText(o);
    const rot = o.rotation || 0;
    c.save();
    if (rot) {
      const cx = o.x + m.w / 2, cy = o.y + m.h / 2;
      c.translate(cx, cy); c.rotate(rot); c.translate(-cx, -cy);
    }
    c.fillStyle = o.color || '#262522';
    c.font = textFontString(o);
    c.textBaseline = 'top';
    const lineH = (o.fontSize || 28) * TEXT_LINE_RATIO;
    textLines(o).forEach((line, i) => c.fillText(line, o.x, o.y + i * lineH));
    c.restore();
  }

  // 画线：直线 / 波浪线 / 点式虚线 / 线段式虚线
  function drawLineStyle(c, o) {
    const x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    const style = o.lineStyle || 'straight';
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (style === 'wave' && len > 0.5) {
      const amp = Math.max(5, (o.width || 3) * 2);
      const waveLen = 26;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const nx = -uy, ny = ux;
      const steps = Math.max(2, Math.ceil(len / 3));
      c.beginPath();
      for (let i = 0; i <= steps; i++) {
        const d = i / steps * len;
        const off = Math.sin(d / waveLen * Math.PI * 2) * amp;
        const px = x1 + ux * d + nx * off;
        const py = y1 + uy * d + ny * off;
        if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
      }
    } else {
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      if (style === 'dotted') {
        c.setLineDash([0.1, Math.max(7, (o.width || 3) * 2.6)]);
        c.lineCap = 'round';
      } else if (style === 'dashed') {
        c.setLineDash([Math.max(10, (o.width || 3) * 4), Math.max(7, (o.width || 3) * 3)]);
      }
    }
  }

  function drawShape(c, o) {
    const s = normalize(o);
    const rot = o.rotation || 0;
    c.save();
    if (rot) {
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      c.translate(cx, cy);
      c.rotate(rot);
      c.translate(-cx, -cy);
    }
    c.beginPath();
    if (o.shape === 'rect') {
      c.rect(s.x, s.y, s.w, s.h);
    } else if (o.shape === 'circle') {
      c.ellipse(s.x + s.w / 2, s.y + s.h / 2, Math.max(0.5, s.w / 2), Math.max(0.5, s.h / 2), 0, 0, Math.PI * 2);
    } else if (o.shape === 'diamond') {
      c.moveTo(s.x + s.w / 2, s.y);
      c.lineTo(s.x + s.w, s.y + s.h / 2);
      c.lineTo(s.x + s.w / 2, s.y + s.h);
      c.lineTo(s.x, s.y + s.h / 2);
      c.closePath();
    } else if (o.shape === 'arrow') {
      const x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(12, o.width * 4);
      c.moveTo(x2, y2);
      c.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
      c.moveTo(x2, y2);
      c.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
    } else if (o.shape === 'line') {
      drawLineStyle(c, o);
    }
    if (fillShape && o.shape !== 'arrow' && o.shape !== 'line') {
      c.fillStyle = o.color;
      c.globalAlpha = 0.16;
      c.fill();
      c.globalAlpha = 1;
    }
    c.strokeStyle = o.color;
    c.lineWidth = o.width;
    c.stroke();
    c.restore();
  }

  function drawObject(c, o) {
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (o.type === 'free') {
      c.strokeStyle = o.color;
      c.lineWidth = o.width;
      if (o.tool === 'marker') c.globalAlpha = 0.35;
      c.beginPath();
      if (o.points.length === 1) {
        c.arc(o.points[0][0], o.points[0][1], c.lineWidth / 2, 0, Math.PI * 2);
        c.fillStyle = o.color;
        c.fill();
      } else {
        c.moveTo(o.points[0][0], o.points[0][1]);
        for (let i = 1; i < o.points.length; i++) c.lineTo(o.points[i][0], o.points[i][1]);
        c.stroke();
      }
    } else if (o.type === 'shape') {
      drawShape(c, o);
    } else if (o.type === 'text') {
      drawText(c, o);
    }
    c.restore();
  }

  function handlePoints(box) {
    return {
      nw: [box.x, box.y],
      n: [box.x + box.w / 2, box.y],
      ne: [box.x + box.w, box.y],
      e: [box.x + box.w, box.y + box.h / 2],
      se: [box.x + box.w, box.y + box.h],
      s: [box.x + box.w / 2, box.y + box.h],
      sw: [box.x, box.y + box.h],
      w: [box.x, box.y + box.h / 2]
    };
  }

  function drawHandles(c, box) {
    c.save();
    c.setLineDash([6, 4]);
    c.strokeStyle = '#3a3834';
    c.lineWidth = 1.6;
    c.strokeRect(box.x, box.y, box.w, box.h);
    c.setLineDash([]);
    const pts = handlePoints(box);
    Object.keys(pts).forEach(k => {
      const p = pts[k];
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#3a3834';
      c.lineWidth = 1.6;
      c.fillRect(p[0] - HS / 2, p[1] - HS / 2, HS, HS);
      c.strokeRect(p[0] - HS / 2, p[1] - HS / 2, HS, HS);
    });
    const rx = box.x + box.w / 2;
    const ry = box.y - ROTATE_GAP;
    c.beginPath();
    c.moveTo(rx, box.y);
    c.lineTo(rx, ry + 8);
    c.strokeStyle = '#3a3834';
    c.lineWidth = 1.4;
    c.stroke();
    c.beginPath();
    c.arc(rx, ry, 8, 0, Math.PI * 2);
    c.fillStyle = '#ffffff';
    c.fill();
    c.stroke();
    c.restore();
  }

  function renderTo(c, s, list, withSelection) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.setTransform(s, 0, 0, s, 0, 0);
    list.forEach(o => { if (!o.__editing) drawObject(c, o); });
    if (current && (current.__selectBox || current.__eraseBox)) {
      const erase = !!current.__eraseBox;
      const bx = Math.min(current.x, current.x + current.w);
      const by = Math.min(current.y, current.y + current.h);
      c.save();
      c.setLineDash([7, 5]);
      c.strokeStyle = erase ? '#dc2626' : '#3a3834';
      c.lineWidth = 1.6;
      c.fillStyle = erase ? 'rgba(220,38,38,.10)' : 'rgba(58,56,52,.07)';
      c.fillRect(bx, by, Math.abs(current.w), Math.abs(current.h));
      c.strokeRect(bx, by, Math.abs(current.w), Math.abs(current.h));
      c.restore();
    } else if (current) {
      drawObject(c, current);
    }
    if (withSelection && selected.length) {
      const box = getSelectionBBox();
      if (box) drawHandles(c, box);
    }
  }

  function render() { renderTo(ctx, scale, objects, true); }

  function pointFromEvent(e) {
    const r = canvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(LOGICAL_W, (e.clientX - r.left) / r.width * LOGICAL_W)),
      Math.max(0, Math.min(LOGICAL_H, (e.clientY - r.top) / r.height * LOGICAL_H))
    ];
  }

  function widthForTool() {
    if (tool === 'pencil') return Math.max(1, strokeWidth * 0.6);
    if (tool === 'marker') return Math.max(10, strokeWidth * 5);
    if (tool === 'pen') return Math.max(1.5, strokeWidth);
    return Math.max(1, strokeWidth);
  }

  function distToSeg(px, py, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(px - a[0], py - a[1]);
    let t = ((px - a[0]) * dx + (py - a[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
  }

  function hitObject(o, x, y) {
    if (o.type === 'shape' || o.type === 'text') {
      const b = getBBox(o);
      const tol = 10;
      return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
    }
    const tol = 10 + (o.width || 3) / 2;
    const pts = o.points;
    if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= tol;
    for (let i = 0; i < pts.length - 1; i++) {
      if (distToSeg(x, y, pts[i], pts[i + 1]) <= tol) return true;
    }
    return false;
  }

  // 精确命中：按实际线条/轮廓判断，而非包围盒。
  // 笔迹与文字沿用原逻辑（笔迹按折线距离、文字按范围）；
  // 图形按真实绘制出的轮廓线段判断，避免点到箭头/图形的包围盒空白处也误删。
  function hitObjectPrecise(o, x, y) {
    if (o.type !== 'shape') return hitObject(o, x, y);
    const tol = Math.max(10, (o.width || 3) / 2 + 6);
    const polys = shapeToPolylines(o);
    for (let i = 0; i < polys.length; i++) {
      const pts = polys[i];
      if (pts.length === 1) {
        if (Math.hypot(x - pts[0][0], y - pts[0][1]) <= tol) return true;
        continue;
      }
      for (let j = 0; j < pts.length - 1; j++) {
        if (distToSeg(x, y, pts[j], pts[j + 1]) <= tol) return true;
      }
    }
    return false;
  }

  function eraserRadius() {
    return Math.max(10, Math.min(60, strokeWidth * 4));
  }

  function currentEraserTool() {
    if (eraserMode === 'box') return 'eraserBox';
    if (eraserMode === 'object') return 'eraserObject';
    return 'eraser';
  }

  function updateEraserCursor() {
    if (tool !== 'eraser' || !eraserPos || !eraserCursorEl) {
      if (eraserCursorEl) eraserCursorEl.style.display = 'none';
      return;
    }
    const cssR = eraserRadius() * (canvas.clientWidth / LOGICAL_W);
    eraserCursorEl.style.width = eraserCursorEl.style.height = (cssR * 2) + 'px';
    eraserCursorEl.style.left = (canvas.offsetLeft + eraserPos[0] / LOGICAL_W * canvas.clientWidth) + 'px';
    eraserCursorEl.style.top = (canvas.offsetTop + eraserPos[1] / LOGICAL_H * canvas.clientHeight) + 'px';
    eraserCursorEl.style.display = 'block';
  }

  function normalizeBox(b) {
    return {
      x: Math.min(b.x, b.x + b.w), y: Math.min(b.y, b.y + b.h),
      w: Math.abs(b.w), h: Math.abs(b.h)
    };
  }

  function clipFreeByBox(o, box) {
    const pts = resample(o.points, 6);
    const kept = pts.filter(pt => !(pt[0] >= box.x && pt[0] <= box.x + box.w && pt[1] >= box.y && pt[1] <= box.y + box.h));
    if (kept.length === pts.length) return null;
    const segments = [];
    let seg = [];
    kept.forEach(pt => {
      if (seg.length && Math.hypot(pt[0] - seg[seg.length - 1][0], pt[1] - seg[seg.length - 1][1]) > 13) {
        if (seg.length > 1) segments.push(seg);
        seg = [];
      }
      seg.push(pt);
    });
    if (seg.length > 1) segments.push(seg);
    return segments;
  }

  function resample(points, step) {
    if (points.length < 2) return points.map(p => [p[0], p[1]]);
    const out = [[points[0][0], points[0][1]]];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(d / step));
      for (let j = 1; j <= n; j++) {
        out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
      }
    }
    return out;
  }

  function quickMiss(o, x, y, r) {
    const b = getBBox(o);
    const nx = Math.max(b.x, Math.min(x, b.x + b.w));
    const ny = Math.max(b.y, Math.min(y, b.y + b.h));
    return Math.hypot(x - nx, y - ny) > r + (o.width || 0) / 2 + 2;
  }

  function eraseFreeAt(o, x, y, r) {
    const pts = resample(o.points, 5);
    const kept = pts.filter(pt => Math.hypot(pt[0] - x, pt[1] - y) > r);
    if (kept.length === pts.length) return { segments: null, removed: false };
    const segments = [];
    let seg = [];
    kept.forEach(pt => {
      if (seg.length && Math.hypot(pt[0] - seg[seg.length - 1][0], pt[1] - seg[seg.length - 1][1]) > 9) {
        if (seg.length > 1) segments.push(seg);
        seg = [];
      }
      seg.push(pt);
    });
    if (seg.length > 1) segments.push(seg);
    return { segments, removed: true };
  }

  function shapeToPolylines(o) {
    const s = normalize(o);
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    let polys = [];
    if (o.shape === 'arrow') {
      const x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      polys.push([[x1, y1], [x2, y2]]);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(12, o.width * 4);
      polys.push([
        [x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7)],
        [x2, y2],
        [x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7)]
      ]);
    } else if (o.shape === 'rect') {
      polys.push([[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h], [s.x, s.y]]);
    } else if (o.shape === 'diamond') {
      polys.push([[cx, s.y], [s.x + s.w, cy], [cx, s.y + s.h], [s.x, cy], [cx, s.y]]);
    } else if (o.shape === 'circle') {
      const pts = [], N = 48;
      for (let i = 0; i <= N; i++) {
        const a = i / N * Math.PI * 2;
        pts.push([cx + Math.cos(a) * Math.max(0.5, s.w / 2), cy + Math.sin(a) * Math.max(0.5, s.h / 2)]);
      }
      polys.push(pts);
    } else if (o.shape === 'line') {
      const x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      const style = o.lineStyle || 'straight';
      const len = Math.hypot(x2 - x1, y2 - y1);
      const steps = Math.max(2, Math.ceil(len / 3));
      const pts = [];
      if (style === 'wave' && len > 0.5) {
        const amp = Math.max(5, (o.width || 3) * 2);
        const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
        const nx = -uy, ny = ux;
        for (let i = 0; i <= steps; i++) {
          const d = i / steps * len;
          const off = Math.sin(d / 26 * Math.PI * 2) * amp;
          pts.push([x1 + ux * d + nx * off, y1 + uy * d + ny * off]);
        }
      } else {
        for (let i = 0; i <= steps; i++) pts.push([x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps]);
      }
      polys.push(pts);
    }
    const rot = o.rotation || 0;
    if (rot) polys = polys.map(poly => poly.map(pt => rotatePoint(pt, [cx, cy], rot)));
    return polys;
  }

  function shapeResidue(o, segments) {
    if (!segments.length) return [];
    return segments.map(pts => ({ type: 'free', tool: 'pen', points: pts, color: o.color, width: o.width }));
  }

  function eraseShapeByCircle(o, x, y, r) {
    const out = [];
    let removed = false;
    shapeToPolylines(o).forEach(poly => {
      const res = eraseFreeAt({ points: poly }, x, y, r);
      if (res.removed) removed = true;
      if (res.segments) out.push(...res.segments);
    });
    return removed ? shapeResidue(o, out) : null;
  }

  function eraseShapeByBox(o, box) {
    const out = [];
    let removed = false;
    shapeToPolylines(o).forEach(poly => {
      const segs = clipFreeByBox({ points: poly }, box);
      if (segs) { removed = true; out.push(...segs); }
    });
    return removed ? shapeResidue(o, out) : null;
  }

  function eraseAt(p) {
    const r = eraserRadius();
    let changed = false;
    const next = [];
    objects.forEach(o => {
      if (quickMiss(o, p[0], p[1], r)) { next.push(o); return; }
      if (o.type === 'free') {
        const res = eraseFreeAt(o, p[0], p[1], r);
        if (!res.removed) { next.push(o); return; }
        if (!res.segments.length) { changed = true; return; }
        res.segments.forEach(seg => next.push({ ...o, points: seg }));
        changed = true;
      } else if (o.type === 'shape') {
        const res = eraseShapeByCircle(o, p[0], p[1], r);
        if (!res) { next.push(o); return; }
        if (!res.length) { changed = true; return; }
        next.push(...res);
        changed = true;
      } else {
        next.push(o);
      }
    });
    if (changed) {
      objects = next;
      erased = true;
      render();
    }
  }

  function intersectsBox(o, box) {
    const b = getBBox(o);
    const bx = Math.min(box.x, box.x + box.w);
    const by = Math.min(box.y, box.y + box.h);
    const bw = Math.abs(box.w), bh = Math.abs(box.h);
    return !(b.x + b.w < bx || bx + bw < b.x || b.y + b.h < by || by + bh < b.y);
  }

  function inBox(box, x, y) {
    return !!box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
  }

  function hitHandle(box, x, y) {
    if (!box) return null;
    const tol = 12;
    const rx = box.x + box.w / 2;
    const ry = box.y - ROTATE_GAP;
    if (Math.hypot(x - rx, y - ry) <= 14) return 'rotate';
    const pts = handlePoints(box);
    for (const k in pts) {
      const p = pts[k];
      if (Math.abs(x - p[0]) <= tol && Math.abs(y - p[1]) <= tol) return k;
    }
    return null;
  }

  function cursorForHandle(h) {
    if (h === 'rotate') return 'grab';
    if (h === 'nw' || h === 'se') return 'nwse-resize';
    if (h === 'ne' || h === 'sw') return 'nesw-resize';
    if (h === 'n' || h === 's') return 'ns-resize';
    return 'ew-resize';
  }

  function snapshot() {
    return { objects: JSON.parse(JSON.stringify(objects)), width: LOGICAL_W, height: LOGICAL_H };
  }

  function pushHistory(snap) {
    undoStack.push(snap || snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function snapObject(o) {
    return {
      o: o,
      x: o.x, y: o.y, w: o.w, h: o.h,
      rotation: o.rotation || 0,
      fontSize: o.fontSize || 28,
      points: o.type === 'free' ? o.points.map(pt => [pt[0], pt[1]]) : null
    };
  }

  function clamp(v, max) { return Math.max(0, Math.min(max, v)); }

  function applyResize(p, keepRatio) {
    const b = transformBox;
    const h = transformHandle;
    const MIN = 8;
    let nx = b.x, ny = b.y, nw = b.w, nh = b.h;

    if (h.indexOf('e') !== -1) nw = Math.max(MIN, p[0] - b.x);
    if (h.indexOf('s') !== -1) nh = Math.max(MIN, p[1] - b.y);
    if (h.indexOf('w') !== -1) { nw = Math.max(MIN, b.x + b.w - p[0]); nx = b.x + b.w - nw; }
    if (h.indexOf('n') !== -1) { nh = Math.max(MIN, b.y + b.h - p[1]); ny = b.y + b.h - nh; }
    if (h === 'n' || h === 's') nw = b.w;
    if (h === 'e' || h === 'w') nh = b.h;

    if (keepRatio && h.length === 2) {
      const ratio = b.w / b.h || 1;
      if (nw / nh > ratio) nw = nh * ratio;
      else nh = nw / ratio;
      if (h.indexOf('w') !== -1) nx = b.x + b.w - nw;
      if (h.indexOf('n') !== -1) ny = b.y + b.h - nh;
    }

    const sx = nw / (b.w || 1), sy = nh / (b.h || 1);
    dragOrigin.forEach(s => {
      const o = s.o;
      if (s.points) {
        o.points = s.points.map(pt => [clamp(nx + (pt[0] - b.x) * sx, LOGICAL_W), clamp(ny + (pt[1] - b.y) * sy, LOGICAL_H)]);
      } else if (o.type === 'text') {
        // 文字按高度方向缩放字号，位置按选框缩放
        o.x = clamp(nx + (s.x - b.x) * sx, LOGICAL_W);
        o.y = clamp(ny + (s.y - b.y) * sy, LOGICAL_H);
        o.fontSize = Math.max(6, Math.round((s.fontSize || 28) * sy));
        const m = measureText(o); o.w = m.w; o.h = m.h;
      } else {
        o.x = clamp(nx + (s.x - b.x) * sx, LOGICAL_W);
        o.y = clamp(ny + (s.y - b.y) * sy, LOGICAL_H);
        o.w = Math.max(1, s.w * sx);
        o.h = Math.max(1, s.h * sy);
      }
    });
  }

  function applyRotate(p, snapAngle) {
    let angle = Math.atan2(p[1] - transformCenter[1], p[0] - transformCenter[0]) - transformStartAngle;
    if (snapAngle) {
      const step = Math.PI / 12;
      angle = Math.round(angle / step) * step;
    }
    dragOrigin.forEach(s => {
      const o = s.o;
      if (s.points) {
        o.points = s.points.map(pt => rotatePoint(pt, transformCenter, angle));
      } else {
        const c = rotatePoint([s.x + s.w / 2, s.y + s.h / 2], transformCenter, angle);
        o.x = c[0] - s.w / 2;
        o.y = c[1] - s.h / 2;
        o.rotation = s.rotation + angle;
      }
    });
  }

  function findTextAt(p) {
    for (let i = objects.length - 1; i >= 0; i--) {
      if (objects[i].type === 'text' && hitObject(objects[i], p[0], p[1])) return objects[i];
    }
    return null;
  }

  function openTextEditor(obj, isNew) {
    editing = { obj, isNew, before: snapshot() };
    obj.__editing = true;
    const ratio = canvas.clientWidth / LOGICAL_W;
    textEditor.value = obj.text || '';
    textEditor.style.fontFamily = obj.fontFamily || 'sans-serif';
    textEditor.style.fontSize = Math.max(12, (obj.fontSize || 28) * ratio) + 'px';
    textEditor.style.color = obj.color || '#262522';
    textEditor.style.left = (canvas.offsetLeft + obj.x * ratio) + 'px';
    textEditor.style.top = (canvas.offsetTop + obj.y * ratio) + 'px';
    textEditor.classList.add('show');
    render();
    if (typeof autoSizeTextEditor === 'function') autoSizeTextEditor();
    // 延迟到下一帧聚焦，避开本次 pointer/mousedown 的默认焦点处理
    requestAnimationFrame(() => {
      if (editing && editing.obj === obj) { textEditor.focus(); textEditor.select(); }
    });
  }

  function commitTextEditor() {
    if (!editing) return;
    const { obj, isNew, before } = editing;
    textEditor.classList.remove('show');
    obj.__editing = false;
    const val = textEditor.value.replace(/\r/g, '');
    editing = null;
    if (!val.trim()) {
      if (isNew) { render(); return; }
      objects = objects.filter(o => o !== obj);
      selected = selected.filter(o => o !== obj);
      pushHistory(before);
      render();
      if (onChange) onChange('draw');
      return;
    }
    const changed = obj.text !== val;
    obj.text = val;
    const m = measureText(obj);
    obj.w = m.w; obj.h = m.h;
    if (isNew) { objects.push(obj); selected = [obj]; }
    if (changed || isNew) {
      pushHistory(before);
      if (onChange) onChange('draw');
    }
    render();
  }

  function cancelTextEditor() {
    if (!editing) return;
    const { obj } = editing;
    textEditor.classList.remove('show');
    obj.__editing = false;
    editing = null;
    render();
  }

  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (editing) { commitTextEditor(); drawing = false; return; }
    const p = pointFromEvent(e);

    if (tool === 'text') {
      // 阻止浏览器默认焦点行为与画布指针捕获抢占输入框焦点
      if (e.preventDefault) e.preventDefault();
      drawing = false;
      const hit = findTextAt(p);
      if (hit) {
        openTextEditor(hit, false);
      } else {
        const obj = { type: 'text', text: '', x: p[0], y: p[1], w: 8, h: textSize * TEXT_LINE_RATIO, fontSize: textSize, fontFamily: textFont, color: textColor, rotation: 0 };
        openTextEditor(obj, true);
      }
      return;
    }

    drawing = true;
    canvas.setPointerCapture(e.pointerId);

    if (tool === 'eraserObject') {
      pendingSnapshot = snapshot();
      selected = [];
      let changed = false;
      for (let i = objects.length - 1; i >= 0; i--) {
        if (hitObjectPrecise(objects[i], p[0], p[1])) { objects.splice(i, 1); changed = true; break; }
      }
      if (changed) { pushHistory(pendingSnapshot); if (onChange) onChange('draw'); }
      render();
      drawing = false;
      return;
    }

    if (tool === 'eraser' || tool === 'eraserBox') {
      mode = tool === 'eraser' ? 'erase' : 'eraseBox';
      pendingSnapshot = snapshot();
      selected = [];
      erased = false;
      if (mode === 'erase') {
        eraserPos = p;
        eraseAt(p);
      } else {
        current = { __eraseBox: true, x: p[0], y: p[1], w: 0, h: 0 };
      }
      updateEraserCursor();
      render();
      return;
    }

    const box = getSelectionBBox();
    const h = hitHandle(box, p[0], p[1]);

    if (h && selected.length) {
      mode = h === 'rotate' ? 'rotate' : 'resize';
      transformHandle = h;
      transformBox = { x: box.x, y: box.y, w: box.w, h: box.h };
      transformCenter = [box.x + box.w / 2, box.y + box.h / 2];
      transformStartAngle = Math.atan2(p[1] - transformCenter[1], p[0] - transformCenter[0]);
      pendingSnapshot = snapshot();
      dragOrigin = selected.map(snapObject);
      canvas.style.cursor = cursorForHandle(h);
      return;
    }

    if (inBox(box, p[0], p[1]) && selected.length) {
      mode = 'move';
      pendingSnapshot = snapshot();
      dragStart = p;
      dragOrigin = selected.map(snapObject);
      canvas.style.cursor = 'grabbing';
      return;
    }

    if (tool === 'select') {
      mode = 'select';
      current = { __selectBox: true, x: p[0], y: p[1], w: 0, h: 0 };
      render();
      return;
    }

    mode = 'draw';
    pendingSnapshot = snapshot();
    selected = [];
    if (['pencil', 'pen', 'marker'].indexOf(tool) !== -1) {
      current = { type: 'free', tool, points: [p], color: strokeColor, width: widthForTool() };
    } else if (tool === 'line') {
      current = { type: 'shape', shape: 'line', lineStyle, x: p[0], y: p[1], w: 0, h: 0, color: strokeColor, width: widthForTool() };
    } else {
      current = { type: 'shape', shape: tool, x: p[0], y: p[1], w: 0, h: 0, color: strokeColor, width: widthForTool() };
    }
    render();
  }

  function onMove(e) {
    if (!drawing) {
      const p = pointFromEvent(e);
      if (tool === 'eraser' || tool === 'eraserBox') {
        eraserPos = p;
        canvas.style.cursor = 'crosshair';
        updateEraserCursor();
        return;
      }
      if (tool === 'eraserObject') { canvas.style.cursor = 'crosshair'; return; }
      if (tool === 'text') { canvas.style.cursor = 'text'; return; }
      if (eraserPos) { eraserPos = null; updateEraserCursor(); }
      const box = getSelectionBBox();
      const h = hitHandle(box, p[0], p[1]);
      if (h) canvas.style.cursor = cursorForHandle(h);
      else if (inBox(box, p[0], p[1]) && selected.length) canvas.style.cursor = 'move';
      else canvas.style.cursor = 'crosshair';
      return;
    }
    const p = pointFromEvent(e);

    if (mode === 'erase') {
      eraserPos = p;
      eraseAt(p);
      updateEraserCursor();
    } else if (mode === 'eraseBox' && current) {
      current.w = p[0] - current.x;
      current.h = p[1] - current.y;
      render();
    } else if (mode === 'select' && current) {
      current.w = p[0] - current.x;
      current.h = p[1] - current.y;
      render();
    } else if (mode === 'move' && dragOrigin) {
      const dx = p[0] - dragStart[0];
      const dy = p[1] - dragStart[1];
      dragOrigin.forEach(s => {
        if (s.points) {
          s.o.points = s.points.map(pt => [clamp(pt[0] + dx, LOGICAL_W), clamp(pt[1] + dy, LOGICAL_H)]);
        } else {
          s.o.x = clamp(s.x + dx, LOGICAL_W);
          s.o.y = clamp(s.y + dy, LOGICAL_H);
        }
      });
      render();
    } else if (mode === 'resize' && dragOrigin) {
      applyResize(p, e.shiftKey);
      render();
    } else if (mode === 'rotate' && dragOrigin) {
      applyRotate(p, e.shiftKey);
      render();
    } else if (mode === 'draw' && current) {
      if (current.type === 'free') current.points.push(p);
      else {
        let w = p[0] - current.x, h = p[1] - current.y;
        // 矩形 / 圆形 / 菱形按住 Shift 锁定为等比例：正方形 / 正圆 / 正菱形
        if (e.shiftKey && current.type === 'shape' && ['rect', 'circle', 'diamond'].indexOf(current.shape) !== -1) {
          const size = Math.max(Math.abs(w), Math.abs(h));
          w = w < 0 ? -size : size;
          h = h < 0 ? -size : size;
        }
        current.w = w; current.h = h;
      }
      render();
    }
  }

  function onUp() {
    if (!drawing) return;
    drawing = false;

    if (mode === 'erase') {
      if (erased && pendingSnapshot) pushHistory(pendingSnapshot);
      canvas.style.cursor = 'crosshair';
      render();
      if (erased && onChange) onChange('draw');
    } else if (mode === 'eraseBox') {
      const raw = current;
      current = null;
      const box = raw ? normalizeBox(raw) : null;
      if (box && (box.w > 3 || box.h > 3)) {
        let changed = false;
        const next = [];
        objects.forEach(o => {
          if (o.type === 'free') {
            const segs = clipFreeByBox(o, box);
            if (!segs) { next.push(o); return; }
            if (!segs.length) { changed = true; return; }
            segs.forEach(seg => next.push({ ...o, points: seg }));
            changed = true;
          } else if (o.type === 'shape') {
            const res = eraseShapeByBox(o, box);
            if (!res) { next.push(o); return; }
            if (!res.length) { changed = true; return; }
            next.push(...res);
            changed = true;
          } else {
            next.push(o);
          }
        });
        if (changed) {
          objects = next;
          if (pendingSnapshot) pushHistory(pendingSnapshot);
          if (onChange) onChange('draw');
        }
      }
      canvas.style.cursor = 'crosshair';
      render();
    } else if (mode === 'select') {
      const box = current;
      current = null;
      if (box && (Math.abs(box.w) > 3 || Math.abs(box.h) > 3)) {
        selected = objects.filter(o => intersectsBox(o, box));
      } else {
        selected = [];
      }
      canvas.style.cursor = 'crosshair';
      render();
    } else if (mode === 'move' || mode === 'resize' || mode === 'rotate') {
      if (pendingSnapshot) pushHistory(pendingSnapshot);
      dragOrigin = null;
      pendingSnapshot = null;
      canvas.style.cursor = 'crosshair';
      render();
      if (onChange) onChange('draw');
    } else if (mode === 'draw') {
      if (current) {
        const meaningful = current.type === 'free'
          ? current.points.length > 1
          : (Math.abs(current.w) > 2 || Math.abs(current.h) > 2);
        if (meaningful && pendingSnapshot) {
          objects.push(current);
          pushHistory(pendingSnapshot);
        }
        current = null;
        render();
        if (onChange) onChange('draw');
      }
    }

    transformBox = null;
    transformHandle = null;
    transformCenter = null;
    dragStart = null;
    pendingSnapshot = null;
    mode = null;
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', () => {
    if (eraserPos) { eraserPos = null; updateEraserCursor(); }
  });
  // Ctrl / ⌘ + 滚轮：以鼠标为圆心缩放画布视图，阻止浏览器整页缩放
  canvas.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(e.clientX, e.clientY, factor);
  }, { passive: false });
  window.addEventListener('resize', resize);

  const toolButtons = document.querySelectorAll('.tool-btn');
  let toolBeforeCtrl = null;

  function syncComboUI(next) {
    const isBrush = ['pencil', 'pen', 'marker'].indexOf(next) !== -1;
    const isErase = next === 'eraser' || next === 'eraserBox' || next === 'eraserObject';
    if (isBrush) {
      const root = document.querySelector('[data-combo="brush"]');
      if (!root) return;
      root.querySelectorAll('[data-role="menu"] button').forEach(b => b.classList.toggle('active', b.dataset.value === next));
      const label = root.querySelector('[data-role="label"]');
      const item = Array.prototype.find.call(root.querySelectorAll('[data-role="menu"] button'), b => b.dataset.value === next);
      if (label && item) label.innerHTML = item.innerHTML;
      const main = root.querySelector('.combo-main');
      if (main) main.dataset.tool = next;
    } else if (next === 'line') {
      const root = document.querySelector('[data-combo="line"]');
      if (!root) return;
      root.querySelectorAll('[data-role="menu"] button').forEach(b => b.classList.toggle('active', b.dataset.value === lineStyle));
      const label = root.querySelector('[data-role="label"]');
      const item = Array.prototype.find.call(root.querySelectorAll('[data-role="menu"] button'), b => b.dataset.value === lineStyle);
      if (label && item) label.innerHTML = item.innerHTML;
    } else if (isErase) {
      const root = document.querySelector('[data-combo="eraser"]');
      if (!root) return;
      const val = next === 'eraserBox' ? 'box' : (next === 'eraserObject' ? 'object' : 'stroke');
      root.querySelectorAll('[data-role="menu"] button').forEach(b => b.classList.toggle('active', b.dataset.value === val));
    }
  }

  function activateTool(next, keepSelection) {
    if (editing && next !== tool) commitTextEditor();
    const isErase = next === 'eraser' || next === 'eraserBox' || next === 'eraserObject';
    const btn = Array.prototype.find.call(toolButtons, b => b.dataset.tool === next || (isErase && b.dataset.tool === 'eraser'));
    if (!btn) return;
    toolButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    tool = next;
    if (['pencil', 'pen', 'marker'].indexOf(next) !== -1) brushType = next;
    syncComboUI(next);
    if (!keepSelection) selected = [];
    eraserPos = null;
    updateEraserCursor();
    canvas.style.cursor = next === 'text' ? 'text' : 'crosshair';
    render();
  }

  toolButtons.forEach(btn => btn.addEventListener('click', () => {
    toolBeforeCtrl = null;
    const raw = btn.dataset.tool;
    const t = raw === 'eraser' ? currentEraserTool() : raw;
    if (['pencil', 'pen', 'marker'].indexOf(t) !== -1) brushType = t;
    activateTool(t);
  }));

  // 供组合下拉调用：切换笔型 / 橡皮擦模式
  window.ComboActions = {
    brush(value) {
      brushType = value;
      activateTool(value, true);
    },
    eraser(value) {
      eraserMode = value === 'box' ? 'box' : (value === 'object' ? 'object' : 'stroke');
      activateTool(currentEraserTool(), true);
    },
    line(value) {
      lineStyle = value;
      activateTool('line', true);
    }
  };
  canvas.style.cursor = 'crosshair';

  document.addEventListener('keydown', e => {
    const drawPanel = document.getElementById('panel-draw');
    if (!drawPanel || !drawPanel.classList.contains('active')) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].indexOf(tag) !== -1) return;
    if (document.activeElement && document.activeElement.isContentEditable) return;

    if (e.key === 'Control') {
      if (!e.repeat && tool !== 'select') {
        toolBeforeCtrl = tool;
        activateTool('select', true);
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (/^[1-7t]$/.test(key)) {
      if (toolBeforeCtrl !== null) toolBeforeCtrl = null;
      const btn = Array.prototype.find.call(toolButtons, b => (b.dataset.key || '').toLowerCase() === key);
      if (btn) {
        e.preventDefault();
        const t = btn.dataset.tool === 'eraser' ? currentEraserTool() : btn.dataset.tool;
        activateTool(t);
      }
    }
  });

  document.addEventListener('keyup', e => {
    if (e.key === 'Control' && toolBeforeCtrl !== null) {
      activateTool(toolBeforeCtrl, true);
      toolBeforeCtrl = null;
    }
  });

  window.addEventListener('blur', () => {
    if (toolBeforeCtrl !== null) {
      activateTool(toolBeforeCtrl, true);
      toolBeforeCtrl = null;
    }
  });

  document.getElementById('drawColor').addEventListener('input', e => { strokeColor = e.target.value; });
  const widthInput = document.getElementById('drawWidth');
  widthInput.addEventListener('input', e => {
    strokeWidth = Number(e.target.value);
    document.getElementById('widthVal').textContent = strokeWidth + 'px';
    updateEraserCursor();
  });
  document.getElementById('fillShape').addEventListener('change', e => { fillShape = e.target.checked; });

  // 文字样式：改动时更新正在编辑的文字或直接更新选中的文字对象
  function applyTextStyleTo(obj) {
    obj.fontSize = textSize;
    obj.fontFamily = textFont;
    obj.color = textColor;
    const m = measureText(obj); obj.w = m.w; obj.h = m.h;
  }
  function syncTextStyle() {
    if (editing) {
      applyTextStyleTo(editing.obj);
      textEditor.style.fontFamily = textFont;
      textEditor.style.fontSize = Math.max(12, textSize * (canvas.clientWidth / LOGICAL_W)) + 'px';
      textEditor.style.color = textColor;
      render();
      return;
    }
    if (!selected.length) return;
    const texts = selected.filter(o => o.type === 'text');
    if (!texts.length) return;
    pushHistory();
    texts.forEach(applyTextStyleTo);
    render();
    if (onChange) onChange('draw');
  }
  document.getElementById('textFont').addEventListener('change', e => { textFont = e.target.value; syncTextStyle(); });
  document.getElementById('textSize').addEventListener('input', e => {
    const v = Math.max(8, Math.min(200, Number(e.target.value) || 28));
    textSize = v; syncTextStyle();
  });
  document.getElementById('textColor').addEventListener('input', e => { textColor = e.target.value; syncTextStyle(); });

  function autoSizeTextEditor() {
    textEditor.style.height = 'auto';
    textEditor.style.height = Math.max(textEditor.scrollHeight, 28) + 'px';
    textEditor.style.width = 'auto';
    textEditor.style.width = Math.max(60, Math.min(textEditor.scrollWidth + 4, canvas.clientWidth * 0.9)) + 'px';
  }
  textEditor.addEventListener('input', autoSizeTextEditor);
  textEditor.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); cancelTextEditor(); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitTextEditor(); }
  });
  textEditor.addEventListener('blur', () => { if (editing) commitTextEditor(); });
  canvas.addEventListener('dblclick', e => {
    if (editing) return;
    const p = pointFromEvent(e);
    const hit = findTextAt(p);
    if (hit) { e.preventDefault(); openTextEditor(hit, false); }
  });

  function applySnapshot(snap) {
    objects = snap.objects || [];
    if (snap.width && snap.height && (snap.width !== LOGICAL_W || snap.height !== LOGICAL_H)) {
      LOGICAL_W = snap.width;
      LOGICAL_H = snap.height;
      resize();
    } else {
      render();
    }
    selected = [];
  }

  document.getElementById('undoBtn').addEventListener('click', () => {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    applySnapshot(undoStack.pop());
    if (onChange) onChange('draw');
  });
  document.getElementById('redoBtn').addEventListener('click', () => {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    applySnapshot(redoStack.pop());
    if (onChange) onChange('draw');
  });
  document.getElementById('expandBtn').addEventListener('click', () => {
    expandCanvas();
    if (window.App && window.App.toast) window.App.toast('画布已扩充，原有内容保持在中心');
  });
  document.getElementById('clearBtn').addEventListener('click', () => {
    if (!objects.length || !confirm('确定清空整个画布吗？')) return;
    pushHistory();
    objects = [];
    selected = [];
    render();
    if (onChange) onChange('draw');
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].indexOf(tag) !== -1) return;
    if (document.activeElement && document.activeElement.isContentEditable) return;
    if (!selected.length) return;
    e.preventDefault();
    pushHistory();
    objects = objects.filter(o => selected.indexOf(o) === -1);
    selected = [];
    render();
    if (onChange) onChange('draw');
  });

  resize();

  window.DrawingBoard = {
    getState() { return { width: LOGICAL_W, height: LOGICAL_H, objects: JSON.parse(JSON.stringify(objects)) }; },
    setState(state) {
      objects = (state && Array.isArray(state.objects)) ? state.objects : [];
      LOGICAL_W = (state && state.width > 0) ? state.width : DEFAULT_W;
      LOGICAL_H = (state && state.height > 0) ? state.height : DEFAULT_H;
      undoStack = []; redoStack = []; selected = []; current = null;
      resize();
    },
    toDataURL(scaleFactor) {
      const f = scaleFactor || 2;
      const tmp = document.createElement('canvas');
      tmp.width = LOGICAL_W * f;
      tmp.height = LOGICAL_H * f;
      renderTo(tmp.getContext('2d'), f, objects, false);
      return tmp.toDataURL('image/png');
    },
    setOnChange(fn) { onChange = fn; },
    expandCanvas,
    resize,
    render
  };
})();
