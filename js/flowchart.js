(function () {
  'use strict';

  // ===== 交互式流程图引擎 =====
  // 结构化模型：{ nodes:[{id,label,shape,x,y}], edges:[{from,to}] }
  // 存于块元素 data-flow，随文档保存 / 载入 / 二次编辑

  const NODE_W = 132;
  const NODE_H = 64;
  const PAD = 56;
  const V_STEP = 118;
  const H_STEP = 196;
  const SHAPES = ['rect', 'diamond', 'round'];

  let onChange = null;
  let seq = 0;

  function uid() { return 'fn' + (++seq) + '-' + Date.now().toString(36); }
  function setOnChange(fn) { onChange = fn; }
  function notify() { if (onChange) onChange('doc'); }

  function genId(model) {
    let id;
    do { id = uid(); } while (model.nodes.some(n => n.id === id));
    return id;
  }

  // ---- 预设模型 ----
  function preset(kind) {
    const M = { nodes: [], edges: [] };
    function add(label, shape, x, y) {
      const id = genId(M);
      M.nodes.push({ id, label, shape: shape || 'rect', x, y });
      return id;
    }
    function link(a, b) { M.edges.push({ from: a, to: b }); }

    if (kind === 'blank') {
      add('开始', 'round', PAD, PAD);
    } else if (kind === 'decision') {
      const a = add('开始', 'round', PAD + H_STEP, PAD);
      const b = add('资料齐全?', 'diamond', PAD + H_STEP, PAD + V_STEP);
      const c = add('审核通过', 'rect', PAD, PAD + V_STEP * 2);
      const d = add('补充资料', 'rect', PAD + H_STEP * 2, PAD + V_STEP * 2);
      link(a, b); link(b, c); link(b, d);
    } else if (kind === 'loop') {
      const a = add('采集数据', 'rect', PAD + H_STEP, PAD);
      const b = add('达标?', 'diamond', PAD + H_STEP, PAD + V_STEP);
      const c = add('记录归档', 'rect', PAD, PAD + V_STEP * 2);
      const d = add('调整参数', 'rect', PAD + H_STEP * 2, PAD + V_STEP * 2);
      link(a, b); link(b, c); link(b, d); link(d, a);
    } else {
      const a = add('开始', 'round', PAD, PAD);
      const b = add('录入信息', 'rect', PAD, PAD + V_STEP);
      const c = add('生成文档', 'rect', PAD, PAD + V_STEP * 2);
      const d = add('导出 PDF', 'rect', PAD, PAD + V_STEP * 3);
      link(a, b); link(b, c); link(c, d);
    }
    return M;
  }

  // ---- 旧 Mermaid 代码转基础模型（尽量解析线性 / 分支）----
  function fromMermaid(code) {
    const M = { nodes: [], edges: [] };
    const lines = (code || '').split('\n').map(s => s.trim()).filter(Boolean)
      .filter(l => !/^(flowchart|graph)\s/i.test(l));
    const map = {};
    let col = 0, row = 0;
    lines.forEach(line => {
      const tokens = line.split(/--+>|-->|---|==+>/);
      tokens.forEach(tok => {
        tok = tok.replace(/\|[^|]*\|/g, '').trim();
        const m = tok.match(/^([A-Za-z0-9_]+)\s*(\[([^\]]*)\]|\{([^}]*)\}|\(([^)]*)\))?$/);
        if (!m) return;
        const key = m[1];
        const label = m[3] || m[4] || m[5] || key;
        const shape = m[4] ? 'diamond' : (m[5] ? 'round' : 'rect');
        const shaped = !!(m[3] || m[4] || m[5]); // 是否带显式形状标注
        if (!map[key]) {
          const id = genId(M);
          map[key] = id;
          M.nodes.push({ id, label, shape, x: PAD + col * H_STEP, y: PAD + row * V_STEP });
          col++; row++;
        } else if (shaped) {
          // 仅当再次出现时带形状标注才更新，避免裸引用覆盖已定义的菱形/圆角
          const n = M.nodes.find(n => n.id === map[key]);
          if (n) { n.label = label; n.shape = shape; }
        }
      });
      for (let i = 0; i < tokens.length - 1; i++) {
        const ka = (tokens[i].match(/^([A-Za-z0-9_]+)/) || [])[1];
        const kb = (tokens[i + 1].match(/^([A-Za-z0-9_]+)/) || [])[1];
        if (ka && kb && map[ka] && map[kb]) M.edges.push({ from: map[ka], to: map[kb] });
      }
    });
    if (!M.nodes.length) M.nodes.push({ id: genId(M), label: '流程图', shape: 'rect', x: PAD, y: PAD });
    normalize(M);
    return M;
  }

  function normalize(model) {
    if (!model.nodes.length) return;
    const minX = Math.min.apply(null, model.nodes.map(n => n.x));
    const minY = Math.min.apply(null, model.nodes.map(n => n.y));
    const dx = PAD - minX, dy = PAD - minY;
    if (dx || dy) model.nodes.forEach(n => { n.x += dx; n.y += dy; });
  }

  function overlap(model, x, y) {
    return model.nodes.some(n => Math.abs(n.x - x) < NODE_W + 14 && Math.abs(n.y - y) < NODE_H + 14);
  }

  function addBranch(model, fromId, dir) {
    const from = model.nodes.find(n => n.id === fromId);
    if (!from) return;
    let x = from.x, y = from.y;
    if (dir === 'n') y -= V_STEP;
    else if (dir === 's') y += V_STEP;
    else if (dir === 'e') x += H_STEP;
    else x -= H_STEP;

    const step = 34;
    let guard = 0;
    while (guard++ < 80 && overlap(model, x, y)) {
      if (dir === 'n') y -= step;
      else if (dir === 's') y += step;
      else if (dir === 'e') x += step;
      else x -= step;
    }
    const id = genId(model);
    model.nodes.push({ id, label: '新节点', shape: 'rect', x, y });
    model.edges.push({ from: fromId, to: id });
    normalize(model);
  }

  function deleteBranch(model, id) {
    const remove = {};
    (function walk(cur) {
      if (remove[cur]) return;
      remove[cur] = true;
      model.edges.filter(e => e.from === cur).forEach(e => walk(e.to));
    })(id);
    model.nodes = model.nodes.filter(n => !remove[n.id]);
    model.edges = model.edges.filter(e => !remove[e.from] && !remove[e.to]);
    normalize(model);
  }

  // ---- 渲染节点 ----
  function makeNodeEl(model, node) {
    const el = document.createElement('div');
    el.className = 'flow-node shape-' + node.shape;
    el.dataset.id = node.id;
    el.style.left = node.x + 'px';
    el.style.top = node.y + 'px';

    // 形状背景用真实元素（html2canvas 对 transform 支持良好，对 clip-path/伪元素支持差）
    const bg = document.createElement('div');
    bg.className = 'fn-bg';
    el.appendChild(bg);

    const label = document.createElement('div');
    label.className = 'fn-label';
    label.textContent = node.label;
    el.appendChild(label);

    // 四向加号
    [['n', '上'], ['e', '右'], ['s', '下'], ['w', '左']].forEach(d => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fn-add fn-add-' + d[0];
      btn.textContent = '+';
      btn.title = '向' + d[1] + '新增分支';
      btn.setAttribute('data-html2canvas-ignore', '');
      btn.addEventListener('mousedown', e => e.stopPropagation());
      btn.addEventListener('click', e => {
        e.stopPropagation();
        addBranch(model, node.id, d[0]);
        saveAndRender(el.closest('.flow-block'), model);
      });
      el.appendChild(btn);
    });

    // 删除分支
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'fn-del';
    del.textContent = '×';
    del.title = '删除该节点及其分支';
    del.setAttribute('data-html2canvas-ignore', '');
    del.addEventListener('mousedown', e => e.stopPropagation());
    del.addEventListener('click', e => {
      e.stopPropagation();
      deleteBranch(model, node.id);
      saveAndRender(el.closest('.flow-block'), model);
    });
    el.appendChild(del);

    // 形状切换
    const shapeBtn = document.createElement('button');
    shapeBtn.type = 'button';
    shapeBtn.className = 'fn-shape';
    shapeBtn.textContent = '◇';
    shapeBtn.title = '切换形状：矩形 / 菱形 / 圆角';
    shapeBtn.setAttribute('data-html2canvas-ignore', '');
    shapeBtn.addEventListener('mousedown', e => e.stopPropagation());
    shapeBtn.addEventListener('click', e => {
      e.stopPropagation();
      const i = SHAPES.indexOf(node.shape);
      node.shape = SHAPES[(i + 1) % SHAPES.length];
      saveAndRender(el.closest('.flow-block'), model);
    });
    el.appendChild(shapeBtn);

    // 双击编辑文字
    label.addEventListener('dblclick', e => {
      e.stopPropagation();
      label.setAttribute('contenteditable', 'true');
      label.classList.add('editing');
      label.focus();
      const sel = window.getSelection();
      const r = document.createRange();
      r.selectNodeContents(label);
      sel.removeAllRanges(); sel.addRange(r);
    });
    label.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); label.blur(); }
    });
    label.addEventListener('blur', () => {
      label.setAttribute('contenteditable', 'false');
      label.classList.remove('editing');
      const text = label.textContent.trim() || '节点';
      if (text !== node.label) {
        node.label = text;
        el.closest('.flow-block').dataset.flow = JSON.stringify(model);
        notify();
      } else {
        label.textContent = node.label;
      }
    });

    return el;
  }

  // ---- 连线 ----
  function borderPoint(node, dx, dy) {
    const cx = node.x + NODE_W / 2, cy = node.y + NODE_H / 2;
    if (!dx && !dy) return [cx, cy];
    const hw = NODE_W / 2 + 2, hh = NODE_H / 2 + 2;
    const scale = Math.min(hw / (Math.abs(dx) || 0.0001), hh / (Math.abs(dy) || 0.0001));
    return [cx + dx * scale, cy + dy * scale];
  }

  function makeEdgesSvg(model, width, height) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'flow-edges');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);

    const defs = document.createElementNS(ns, 'defs');
    const marker = document.createElementNS(ns, 'marker');
    marker.setAttribute('id', 'flowArrow');
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '9');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('orient', 'auto-start-reverse');
    const mp = document.createElementNS(ns, 'path');
    mp.setAttribute('d', 'M1 1L9 5L1 9');
    mp.setAttribute('fill', 'none');
    mp.setAttribute('stroke', '#4a4741');
    mp.setAttribute('stroke-width', '1.6');
    mp.setAttribute('stroke-linecap', 'round');
    mp.setAttribute('stroke-linejoin', 'round');
    marker.appendChild(mp); defs.appendChild(marker); svg.appendChild(defs);

    model.edges.forEach(e => {
      const a = model.nodes.find(n => n.id === e.from);
      const b = model.nodes.find(n => n.id === e.to);
      if (!a || !b) return;
      const acx = a.x + NODE_W / 2, acy = a.y + NODE_H / 2;
      const bcx = b.x + NODE_W / 2, bcy = b.y + NODE_H / 2;
      const dx = bcx - acx, dy = bcy - acy;
      const p1 = borderPoint(a, dx, dy);
      const p2 = borderPoint(b, -dx, -dy);
      const line = document.createElementNS(ns, 'path');
      line.setAttribute('d', 'M' + p1[0] + ' ' + p1[1] + 'L' + p2[0] + ' ' + p2[1]);
      line.setAttribute('class', 'flow-edge');
      line.setAttribute('marker-end', 'url(#flowArrow)');
      svg.appendChild(line);
    });
    return svg;
  }

  function renderBlock(block) {
    // 兼容旧版：mermaid-block → flow-block
    if (block.classList.contains('mermaid-block')) {
      block.classList.remove('mermaid-block');
      block.classList.add('flow-block');
    }
    let model;
    try { model = JSON.parse(block.dataset.flow || ''); } catch (err) { model = null; }
    if (!model || !Array.isArray(model.nodes) || !Array.isArray(model.edges)) {
      // 旧 mermaid 数据转换
      const legacy = block.dataset.mermaid || '';
      model = fromMermaid(legacy);
      block.dataset.flow = JSON.stringify(model);
    }

    const stage = document.createElement('div');
    stage.className = 'flow-stage';

    let maxX = 0, maxY = 0;
    model.nodes.forEach(n => { maxX = Math.max(maxX, n.x + NODE_W); maxY = Math.max(maxY, n.y + NODE_H); });
    const width = Math.max(maxX + PAD, 240);
    const height = Math.max(maxY + PAD, 140);
    stage.style.width = width + 'px';
    stage.style.height = height + 'px';

    stage.appendChild(makeEdgesSvg(model, width, height));
    model.nodes.forEach(n => stage.appendChild(makeNodeEl(model, n)));

    // 整块操作条（hover 显示，不参与 PDF）
    const tools = document.createElement('div');
    tools.className = 'flow-tools';
    tools.setAttribute('data-html2canvas-ignore', '');
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = '重置';
    editBtn.title = '重置为预设模板';
    const delBlock = document.createElement('button');
    delBlock.type = 'button';
    delBlock.textContent = '删除整块';
    delBlock.title = '删除整个流程图';
    tools.appendChild(editBtn); tools.appendChild(delBlock);
    editBtn.addEventListener('mousedown', e => e.stopPropagation());
    delBlock.addEventListener('mousedown', e => e.stopPropagation());
    editBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (window.FlowChartUI && window.FlowChartUI.onReset) window.FlowChartUI.onReset(block);
    });
    delBlock.addEventListener('click', e => {
      e.stopPropagation();
      block.remove();
      notify();
    });

    block.innerHTML = '';
    block.appendChild(tools);
    block.appendChild(stage);
    block.dataset.flow = JSON.stringify(model);
  }

  function saveAndRender(block, model) {
    if (!block) return;
    block.dataset.flow = JSON.stringify(model);
    renderBlock(block);
    notify();
  }

  function createBlock(model) {
    const block = document.createElement('div');
    block.className = 'flow-block';
    block.contentEditable = 'false';
    block.dataset.flow = JSON.stringify(model || preset('blank'));
    renderBlock(block);
    return block;
  }

  function renderAll(root) {
    const scope = root || document;
    const blocks = scope.querySelectorAll('.flow-block, .mermaid-block');
    Array.prototype.forEach.call(blocks, renderBlock);
  }

  window.FlowChart = {
    preset, fromMermaid, createBlock, renderBlock, renderAll, setOnChange
  };
})();
