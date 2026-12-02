(function () {
  'use strict';

  // 通用「主按钮 + 小箭头 + 弹出菜单」组合下拉
  document.querySelectorAll('[data-combo]').forEach(root => {
    const arrow = root.querySelector('[data-role="arrow"]');
    const menu = root.querySelector('[data-role="menu"]');
    const items = Array.prototype.slice.call(menu.querySelectorAll('button[data-value]'));
    if (!arrow || !menu) return;

    function close() {
      menu.classList.remove('open');
      root.classList.remove('open');
    }
    function open() {
      document.querySelectorAll('.combo-menu.open').forEach(m => { if (m !== menu) m.classList.remove('open'); });
      document.querySelectorAll('[data-combo].open').forEach(r => { if (r !== root) r.classList.remove('open'); });
      menu.classList.add('open');
      root.classList.add('open');
    }
    function toggle() { if (menu.classList.contains('open')) close(); else open(); }

    function preserveSelection() {
      const combo = root.dataset.combo;
      if (combo === 'fontFamily' || combo === 'fontSize') {
        const sel = document.getElementById(combo);
        if (sel) sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      }
    }

    arrow.addEventListener('mousedown', preserveSelection);
    arrow.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    const fieldBtn = root.querySelector('[data-role="field"]');
    if (fieldBtn) {
      fieldBtn.addEventListener('mousedown', preserveSelection);
      fieldBtn.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    }
    root.addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', close);
    window.addEventListener('scroll', close, true);

    items.forEach(item => {
      item.addEventListener('mousedown', e => { e.preventDefault(); preserveSelection(); });
      item.addEventListener('click', e => {
        e.stopPropagation();
        items.forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        close();
        const value = item.dataset.value;
        const combo = root.dataset.combo;
        if (combo === 'fontFamily' || combo === 'fontSize') {
          const label = root.querySelector('[data-role="field"]');
          if (label) label.innerHTML = item.innerHTML;
          const sel = document.getElementById(combo);
          const option = Array.prototype.find.call(sel.options, o => o.value === value);
          if (!option) {
            option = document.createElement('option');
            option.value = value;
            sel.appendChild(option);
          }
          sel.value = value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (combo === 'brush' || combo === 'line') {
          const label = root.querySelector('[data-role="label"]');
          if (label) label.innerHTML = item.innerHTML;
          if (combo === 'brush') {
            const main = root.querySelector('.combo-main');
            if (main) main.dataset.tool = value;
          }
          if (window.ComboActions && window.ComboActions[combo]) window.ComboActions[combo](value);
        } else if (combo === 'eraser') {
          if (window.ComboActions && window.ComboActions.eraser) window.ComboActions.eraser(value);
        }
      });
    });
  });
})();
