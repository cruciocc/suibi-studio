(function () {
  'use strict';

  const editor = document.getElementById('editor');
  const editorPh = document.getElementById('editorPh');
  const ctxMenu = document.getElementById('ctxMenu');
  let savedRange = null;
  let onChange = null;
  let ctxBlock = null;

  const BLOCK_TAGS = ['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'table', 'hr', 'ul', 'ol', 'pre', 'section'];
  try { document.execCommand('styleWithCSS', false, true); } catch (e) {}

  function isBlockEl(el) {
    if (!el || el.nodeType !== 1) return false;
    if (BLOCK_TAGS.indexOf(el.tagName.toLowerCase()) !== -1) return true;
    const d = window.getComputedStyle(el).display;
    return d === 'block' || d === 'list-item' || d === 'table';
  }

  function normalizeBlocks() {
    const frag = document.createDocumentFragment();
    let pending = null;
    Array.prototype.slice.call(editor.childNodes).forEach(node => {
      if (node.nodeType === 1 && isBlockEl(node)) {
        if (pending && pending.childNodes.length) frag.appendChild(pending);
        pending = null;
        frag.appendChild(node);
      } else {
        if (!pending) pending = document.createElement('div');
        pending.appendChild(node);
      }
    });
    if (pending && pending.childNodes.length) frag.appendChild(pending);
    editor.innerHTML = '';
    editor.appendChild(frag);
    if (!editor.children.length) editor.innerHTML = '<div><br></div>';
  }

  function updatePlaceholder() {
    if (!editorPh) return;
    const empty = !editor.textContent.trim() && !editor.querySelector('img, table, .mermaid-block, .flow-block, hr');
    editorPh.classList.toggle('show', empty);
  }

  function inEditor(node) {
    return node && (node === editor || editor.contains(node));
  }
  function saveRange() {
    const sel = window.getSelection();
    if (sel.rangeCount && inEditor(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
  }
  function restoreRange() {
    editor.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    if (savedRange) sel.addRange(savedRange);
    else { const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); sel.addRange(r); }
  }
  editor.addEventListener('mouseup', saveRange);
  editor.addEventListener('keyup', saveRange);
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (sel.rangeCount && inEditor(sel.anchorNode)) saveRange();
  });
  editor.addEventListener('input', () => { updatePlaceholder(); if (onChange) onChange('doc'); });

  function getCurrentBlock() {
    let node = null;
    const sel = window.getSelection();
    if (sel.rangeCount) node = sel.getRangeAt(0).startContainer;
    else if (savedRange) node = savedRange.startContainer;
    if (!node) return null;
    if (node.nodeType === 3) node = node.parentElement;
    while (node && node !== editor && !isBlockEl(node)) node = node.parentElement;
    if (!node) return null;
    return node === editor ? (editor.firstElementChild || null) : node;
  }

  function isBlockEmpty(block) {
    if (!block || block.textContent.trim()) return false;
    return !block.querySelector('img, table, svg, hr, .mermaid-block, .flow-block');
  }

  function isCaretAtStart(block) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return false;
    const r = sel.getRangeAt(0);
    if (!r.collapsed || !inEditor(r.startContainer)) return false;
    const pre = document.createRange();
    pre.selectNodeContents(block);
    try { pre.setEnd(r.startContainer, r.startOffset); } catch (err) { return false; }
    return pre.toString().length === 0 && pre.cloneContents().childNodes.length === 0;
  }

  function placeCaret(node, offset) {
    editor.focus();
    const r = document.createRange();
    r.setStart(node, offset == null ? 0 : offset);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    saveRange();
  }

  function hasIndent(block) {
    return !!(block && block.style.textIndent && block.style.textIndent !== '0' && block.style.textIndent !== '0px');
  }

  editor.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;

    if (e.key === 'Enter' && !e.shiftKey) {
      const block = getCurrentBlock();
      if (!block || !hasIndent(block)) return;
      e.preventDefault();

      if (isBlockEmpty(block)) {
        block.style.textIndent = '';
        if (!block.firstChild) block.appendChild(document.createElement('br'));
        placeCaret(block, 0);
      } else {
        const sel = window.getSelection();
        const range = sel.getRangeAt(0);
        const tail = range.cloneRange();
        tail.setEndAfter(block.lastChild || block);
        const frag = tail.extractContents();
        const newBlock = document.createElement(block.tagName.toLowerCase() === 'li' ? 'li' : 'div');
        newBlock.style.textIndent = block.style.textIndent;
        newBlock.appendChild(frag);
        if (!newBlock.textContent.trim() && !newBlock.querySelector('img, table, svg, .mermaid-block, .flow-block')) {
          newBlock.appendChild(document.createElement('br'));
        }
        block.after(newBlock);
        placeCaret(newBlock, 0);
      }
      updatePlaceholder();
      if (onChange) onChange('doc');
      return;
    }

    if (e.key === 'Backspace') {
      const block = getCurrentBlock();
      if (!block || !hasIndent(block)) return;
      if (!isCaretAtStart(block)) return;
      e.preventDefault();
      block.style.textIndent = '';
      if (onChange) onChange('doc');
    }
  });

  function blockFromPoint(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        range = document.createRange();
        range.setStart(p.offsetNode, p.offset);
        range.collapse(true);
      }
    }
    if (range && inEditor(range.startContainer)) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      saveRange();
    }
    return getCurrentBlock();
  }

  function syncCtxMenu() {
    if (!ctxMenu) return;
    const indentBtn = ctxMenu.querySelector('[data-act="indentToggle"]');
    indentBtn.classList.toggle('active', hasIndent(ctxBlock));
    indentBtn.textContent = hasIndent(ctxBlock) ? '取消首行缩进' : '首行缩进 2 字符';
    const align = (ctxBlock && ctxBlock.style.textAlign) || 'left';
    ['left', 'center', 'right'].forEach(a => {
      ctxMenu.querySelector('[data-act="align-' + a + '"]').classList.toggle('active', align === a);
    });
    const lh = ctxBlock ? ctxBlock.style.lineHeight : '';
    ['1', '1.5', '2'].forEach(v => {
      ctxMenu.querySelector('[data-act="line-' + v + '"]').classList.toggle('active', lh === v || (v === '1.5' && lh === '1.5'));
    });
  }

  function showCtxMenu(x, y) {
    ctxMenu.classList.add('show');
    const w = ctxMenu.offsetWidth;
    const h = ctxMenu.offsetHeight;
    ctxMenu.style.left = Math.max(6, Math.min(x, window.innerWidth - w - 8)) + 'px';
    ctxMenu.style.top = Math.max(6, Math.min(y, window.innerHeight - h - 8)) + 'px';
  }

  function hideCtxMenu() {
    if (!ctxMenu) return;
    ctxMenu.classList.remove('show');
    ctxBlock = null;
  }

  editor.addEventListener('contextmenu', e => {
    e.preventDefault();
    ctxBlock = blockFromPoint(e.clientX, e.clientY);
    syncCtxMenu();
    showCtxMenu(e.clientX, e.clientY);
  });

  if (ctxMenu) {
    ctxMenu.addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn || !ctxBlock) return;
      const act = btn.dataset.act;
      const b = ctxBlock;
      if (act === 'indentToggle') {
        b.style.textIndent = hasIndent(b) ? '' : '2em';
      } else if (act.indexOf('align-') === 0) {
        b.style.textAlign = act.slice(6);
      } else if (act.indexOf('line-') === 0) {
        b.style.lineHeight = act.slice(5);
      }
      hideCtxMenu();
      updatePlaceholder();
      if (onChange) onChange('doc');
    });
  }

  document.addEventListener('mousedown', e => {
    if (!ctxMenu || !ctxMenu.classList.contains('show')) return;
    if (ctxMenu.contains(e.target)) return;
    hideCtxMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCtxMenu(); });
  window.addEventListener('scroll', hideCtxMenu, true);

  function exec(cmd, value) {
    restoreRange();
    document.execCommand(cmd, false, value || null);
    saveRange();
    if (onChange) onChange('doc');
  }

  document.querySelectorAll('#docToolbar [data-cmd]').forEach(btn => {
    btn.addEventListener('mousedown', e => e.preventDefault());
    btn.addEventListener('click', () => exec(btn.dataset.cmd));
  });

  document.getElementById('fontFamily').addEventListener('mousedown', saveRange);
  document.getElementById('fontFamily').addEventListener('change', e => exec('fontName', e.target.value));
  document.getElementById('fontSize').addEventListener('mousedown', saveRange);
  document.getElementById('fontSize').addEventListener('change', e => {
    const px = e.target.value;
    restoreRange();
    try { document.execCommand('styleWithCSS', false, false); } catch (err) {}
    document.execCommand('fontSize', false, '7');
    editor.querySelectorAll('font[size="7"]').forEach(f => {
      f.removeAttribute('size');
      f.style.fontSize = px + 'px';
    });
    try { document.execCommand('styleWithCSS', false, true); } catch (err) {}
    saveRange();
    if (onChange) onChange('doc');
  });
  document.getElementById('fontColor').addEventListener('input', e => exec('foreColor', e.target.value));

  function insertHTML(html) {
    restoreRange();
    document.execCommand('insertHTML', false, html);
    saveRange();
    updatePlaceholder();
    if (onChange) onChange('doc');
  }

  const tableModal = document.getElementById('tableModal');
  document.getElementById('insertTableBtn').addEventListener('click', () => tableModal.classList.add('show'));
  document.getElementById('tableConfirm').addEventListener('click', () => {
    const rows = Math.max(1, Math.min(30, Number(document.getElementById('tableRows').value) || 3));
    const cols = Math.max(1, Math.min(12, Number(document.getElementById('tableCols').value) || 3));
    const withHeader = document.getElementById('tableHeader').checked;
    let html = '<table>';
    for (let r = 0; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) {
        const tag = (r === 0 && withHeader) ? 'th' : 'td';
        html += '<' + tag + '><br></' + tag + '>';
      }
      html += '</tr>';
    }
    html += '</table><p><br></p>';
    insertHTML(html);
    window.TableTools.enhanceAll(editor);
    tableModal.classList.remove('show');
  });

  document.getElementById('insertHrBtn').addEventListener('click', () => insertHTML('<hr><p><br></p>'));

  const imageInput = document.getElementById('imageInput');
  document.getElementById('insertImageBtn').addEventListener('click', () => imageInput.click());
  imageInput.addEventListener('change', () => {
    const file = imageInput.files && imageInput.files[0];
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) { window.App.toast('图片过大，请选择 12MB 以内'); imageInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      insertHTML('<img src="' + reader.result + '" alt="图片"><p><br></p>');
      imageInput.value = '';
    };
    reader.readAsDataURL(file);
  });

  // ===== 图片边框缩放：拖动自由调节，Shift 等比（保持文档流，仅调整宽高）=====
  const imgResizer = document.getElementById('imgResizer');
  const editorShell = editor.parentElement;
  let selectedImg = null;
  const MIN_IMG = 24;

  function hideImgResizer() {
    if (selectedImg) selectedImg.classList.remove('img-selected');
    selectedImg = null;
    if (imgResizer) imgResizer.classList.remove('show');
  }

  function placeImgResizer() {
    if (!selectedImg || !imgResizer || !editor.contains(selectedImg)) { if (imgResizer) imgResizer.classList.remove('show'); return; }
    const sr = editorShell.getBoundingClientRect();
    const ir = selectedImg.getBoundingClientRect();
    imgResizer.style.left = (ir.left - sr.left) + 'px';
    imgResizer.style.top = (ir.top - sr.top) + 'px';
    imgResizer.style.width = ir.width + 'px';
    imgResizer.style.height = ir.height + 'px';
  }

  function selectImg(img) {
    if (selectedImg === img) { placeImgResizer(); return; }
    if (selectedImg) selectedImg.classList.remove('img-selected');
    selectedImg = img;
    img.classList.add('img-selected');
    imgResizer.classList.add('show');
    placeImgResizer();
  }

  // 编辑器内点击图片时选中；点空白处取消
  editor.addEventListener('click', e => {
    const img = e.target.closest && e.target.closest('img');
    if (img && editor.contains(img)) selectImg(img);
    else hideImgResizer();
  });
  // 点击编辑器外部时取消选中（拖动控制点时不取消）
  document.addEventListener('mousedown', e => {
    if (!selectedImg) return;
    if (imgResizer.contains(e.target) || e.target === selectedImg) return;
    hideImgResizer();
  });
  window.addEventListener('resize', () => { if (selectedImg) placeImgResizer(); });
  document.querySelector('.workspace').addEventListener('scroll', () => { if (selectedImg) placeImgResizer(); }, true);

  // 控制点拖动缩放
  if (imgResizer) {
    imgResizer.querySelectorAll('.ir-handle').forEach(handle => {
      handle.addEventListener('mousedown', e => {
        if (!selectedImg) return;
        e.preventDefault();
        e.stopPropagation();
        const dir = handle.dataset.dir;
        const img = selectedImg;
        const ir = img.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const ow = ir.width, oh = ir.height;
        const ratio = ow / oh;

        function onMove(ev) {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          let w = ow, h = oh;

          if (dir.indexOf('e') !== -1) w = Math.max(MIN_IMG, ow + dx);
          else if (dir.indexOf('w') !== -1) w = Math.max(MIN_IMG, ow - dx);

          if (dir.indexOf('s') !== -1) h = Math.max(MIN_IMG, oh + dy);
          else if (dir.indexOf('n') !== -1) h = Math.max(MIN_IMG, oh - dy);

          // Shift 等比
          if (ev.shiftKey) {
            if (dir === 'e' || dir === 'w') h = Math.max(MIN_IMG, w / ratio);
            else if (dir === 'n' || dir === 's') w = Math.max(MIN_IMG, h * ratio);
            else {
              if (Math.abs(w - ow) / ow >= Math.abs(h - oh) / oh) h = Math.max(MIN_IMG, w / ratio);
              else w = Math.max(MIN_IMG, h * ratio);
            }
          }

          img.style.width = w + 'px';
          img.style.height = h + 'px';
          placeImgResizer();
        }

        function onUp() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          if (onChange) onChange('doc');
          placeImgResizer();
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    });
  }

  const flowModal = document.getElementById('flowModal');
  const flowModalTitle = document.getElementById('flowModalTitle');
  let flowTargetBlock = null;

  function openFlowModal(targetBlock) {
    flowTargetBlock = targetBlock || null;
    if (flowModalTitle) flowModalTitle.textContent = targetBlock ? '重置流程图' : '插入流程图';
    flowModal.classList.add('show');
  }

  document.getElementById('insertFlowBtn').addEventListener('click', () => openFlowModal(null));

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  // 选择模板：新建或重置
  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const model = window.FlowChart.preset(btn.dataset.preset);
      flowModal.classList.remove('show');
      if (flowTargetBlock) {
        flowTargetBlock.dataset.flow = JSON.stringify(model);
        window.FlowChart.renderBlock(flowTargetBlock);
        flowTargetBlock = null;
        updatePlaceholder();
        if (onChange) onChange('doc');
        return;
      }
      const block = window.FlowChart.createBlock(model);
      restoreRange();
      const sel = window.getSelection();
      if (sel.rangeCount) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(block);
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        block.after(p);
        range.setStart(p.firstChild, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        editor.appendChild(block);
      }
      saveRange();
      updatePlaceholder();
      if (onChange) onChange('doc');
    });
  });

  // 流程图块内「重置」按钮：打开模板选择
  window.FlowChartUI = {
    onReset(block) { openFlowModal(block); }
  };

  function renderBlock(block) {
    window.FlowChart.renderBlock(block);
  }

  function renderAll() {
    window.FlowChart.renderAll(editor);
    window.TableTools.enhanceAll(editor);
  }

  window.FlowChart.setOnChange(() => { updatePlaceholder(); if (onChange) onChange('doc'); });
  window.TableTools.setOnChange(() => { updatePlaceholder(); if (onChange) onChange('doc'); });

  normalizeBlocks();
  updatePlaceholder();

  window.DocEditor = {
    getHTML() { return editor.innerHTML; },
    setHTML(html) {
      editor.innerHTML = html || '';
      normalizeBlocks();
      updatePlaceholder();
      renderAll();
    },
    renderAll,
    focus() { editor.focus(); },
    setOnChange(fn) { onChange = fn; }
  };
})();
