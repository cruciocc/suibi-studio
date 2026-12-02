(function () {
  'use strict';

  // 表格内的操作按钮通过 data 属性标识，事件委托绑定在 document 上，
  // 因此保存/重新载入文档后无需重新绑定即可继续使用。
  const ACT = 'data-tbl-act';
  let onChange = null;

  const BTNS = [
    { act: 'rowBefore', cls: 'tc-add tc-n', sym: '+', title: '在上方插入一行' },
    { act: 'rowAfter',  cls: 'tc-add tc-s', sym: '+', title: '在下方插入一行' },
    { act: 'colBefore', cls: 'tc-add tc-w', sym: '+', title: '在左侧插入一列' },
    { act: 'colAfter',  cls: 'tc-add tc-e', sym: '+', title: '在右侧插入一列' },
    { act: 'delRow',    cls: 'tc-del tc-dr', sym: '×', title: '删除当前行' },
    { act: 'delCol',    cls: 'tc-del tc-dc', sym: '×', title: '删除当前列' }
  ];

  function makeBtn(cfg) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cfg.cls;
    b.setAttribute(ACT, cfg.act);
    b.setAttribute('data-html2canvas-ignore', '');
    b.setAttribute('contenteditable', 'false');
    b.title = cfg.title;
    b.textContent = cfg.sym;
    return b;
  }

  function enhanceCell(cell) {
    const tag = cell.tagName;
    if (tag !== 'TD' && tag !== 'TH') return;
    if (cell.querySelector('[' + ACT + ']')) return;
    BTNS.forEach(cfg => cell.appendChild(makeBtn(cfg)));
  }

  function enhanceTable(table) {
    if (!table || table.tagName !== 'TABLE') return;
    Array.prototype.forEach.call(table.querySelectorAll('td, th'), enhanceCell);
  }

  function enhanceAll(root) {
    const scope = root || document;
    Array.prototype.forEach.call(scope.querySelectorAll('table'), enhanceTable);
  }

  function notify() { if (onChange) onChange(); }

  // 只删除单元格里的正文内容，保留操作按钮
  function clearCell(cell) {
    Array.prototype.slice.call(cell.childNodes).forEach(node => {
      if (node.nodeType === 1 && node.hasAttribute && node.hasAttribute(ACT)) return;
      cell.removeChild(node);
    });
    if (!cell.childNodes.length) cell.appendChild(document.createElement('br'));
  }

  function isHeaderCell(cell) {
    return cell && cell.tagName === 'TH';
  }

  function newCell(asHeader) {
    const cell = document.createElement(asHeader ? 'th' : 'td');
    cell.appendChild(document.createElement('br'));
    enhanceCell(cell);
    return cell;
  }

  function insertRow(table, at) {
    const rows = table.rows;
    if (!rows.length) return;
    const cols = rows[0].cells.length;
    const header = isHeaderCell(rows[0].cells[0]) && at === 0;
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) tr.appendChild(newCell(header));
    const ref = rows[at] || null;
    // 插到同一节（thead/tbody）内，兼容带表头的表格
    (ref ? ref.parentElement : rows[0].parentElement).insertBefore(tr, ref);
    notify();
  }

  function insertCol(table, at) {
    Array.prototype.forEach.call(table.rows, (tr, ri) => {
      const header = ri === 0 && isHeaderCell(tr.cells[0]);
      const cell = newCell(header);
      tr.insertBefore(cell, tr.cells[at] || null);
    });
    notify();
  }

  function deleteRow(table, ri) {
    // 最后一行删除后整块表格移除
    if (table.rows.length <= 1) { table.parentElement.removeChild(table); notify(); return; }
    table.deleteRow(ri);
    notify();
  }

  function deleteCol(table, ci) {
    const cols = table.rows.length ? table.rows[0].cells.length : 0;
    if (cols <= 1) { table.parentElement.removeChild(table); notify(); return; }
    Array.prototype.forEach.call(table.rows, tr => {
      if (tr.cells[ci]) tr.deleteCell(ci);
    });
    notify();
  }

  document.addEventListener('click', e => {
    const t = e.target;
    if (!t || !t.closest) return;
    const btn = t.closest('[' + ACT + ']');
    if (!btn) return;
    const cell = btn.parentElement;
    if (!cell || !cell.closest || !cell.closest('#editor')) return;
    const row = cell.parentElement;
    if (!row || !row.parentElement) return;
    const table = row.parentElement.tagName === 'TABLE' ? row.parentElement : row.parentElement.parentElement;
    if (!table || table.tagName !== 'TABLE') return;
    const ri = row.rowIndex;
    const ci = cell.cellIndex;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.getAttribute(ACT);
    if (act === 'rowBefore') insertRow(table, ri);
    else if (act === 'rowAfter') insertRow(table, ri + 1);
    else if (act === 'colBefore') insertCol(table, ci);
    else if (act === 'colAfter') insertCol(table, ci + 1);
    else if (act === 'delRow') deleteRow(table, ri);
    else if (act === 'delCol') deleteCol(table, ci);
  });

  window.TableTools = {
    enhanceAll,
    enhanceTable,
    setOnChange(fn) { onChange = fn; }
  };
})();
