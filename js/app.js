(function () {
  'use strict';

  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  const tabs = document.querySelectorAll('.tab');
  const panels = { doc: document.getElementById('panel-doc'), draw: document.getElementById('panel-draw') };
  let activeTab = 'doc';

  tabs.forEach(tab => tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    activeTab = tab.dataset.tab;
    Object.keys(panels).forEach(k => panels[k].classList.toggle('active', k === activeTab));
    if (activeTab === 'draw') requestAnimationFrame(() => window.DrawingBoard.resize());
  }));

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('.modal').classList.remove('show'));
  });
  document.querySelectorAll('.modal').forEach(m => {
    m.addEventListener('click', e => { if (e.target === m) m.classList.remove('show'); });
  });

  function download(text, filename, mime) {
    const blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function stamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function buildSaveData() {
    const data = {
      format: 'docdraw-studio',
      version: 1,
      type: activeTab,
      savedAt: new Date().toISOString()
    };
    if (activeTab === 'doc') data.html = window.DocEditor.getHTML();
    else data.board = window.DrawingBoard.getState();
    return JSON.stringify(data, null, 2);
  }

  const saveModal = document.getElementById('saveModal');
  const saveNameInput = document.getElementById('saveName');
  let pendingSaveText = '';

  async function saveLocalFile() {
    const text = buildSaveData();
    const defaultName = (activeTab === 'doc' ? '文档-' : '绘图-') + stamp() + '.ddjson';
    // 优先使用原生「另存为」对话框：可自选存储位置并修改文件名
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: defaultName });
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
        toast('已保存到你选择的位置');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // 用户主动取消
        console.warn('另存为对话框不可用，改用默认下载方式：', err);
      }
    }
    // 降级：不支持原生对话框时，自定义文件名后保存到浏览器默认下载目录
    pendingSaveText = text;
    saveNameInput.value = defaultName;
    saveModal.classList.add('show');
    setTimeout(() => { saveNameInput.focus(); saveNameInput.select(); }, 50);
  }

  document.getElementById('btnSave').addEventListener('click', saveLocalFile);
  document.getElementById('saveConfirm').addEventListener('click', () => {
    const name = (saveNameInput.value || '').trim();
    if (!name) { toast('请输入文件名'); return; }
    download(pendingSaveText, /\.ddjson$/i.test(name) ? name : name + '.ddjson');
    saveModal.classList.remove('show');
    toast('已保存，可随时用「打开文件」继续编辑');
  });
  saveNameInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('saveConfirm').click();
  });

  const fileInput = document.getElementById('fileInput');
  document.getElementById('btnOpen').addEventListener('click', () => fileInput.click());
  function openFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (data.format !== 'docdraw-studio') throw new Error('文件格式不匹配');
        if (data.type === 'doc' && typeof data.html === 'string') {
          window.DocEditor.setHTML(data.html);
          tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === 'doc'));
          Object.keys(panels).forEach(k => panels[k].classList.toggle('active', k === 'doc'));
          activeTab = 'doc';
          toast('文档已载入，可继续编辑');
        } else if (data.type === 'draw' && data.board) {
          window.DrawingBoard.setState(data.board);
          tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === 'draw'));
          Object.keys(panels).forEach(k => panels[k].classList.toggle('active', k === 'draw'));
          activeTab = 'draw';
          requestAnimationFrame(() => window.DrawingBoard.resize());
          toast('绘图已载入，可继续编辑');
        } else {
          throw new Error('文件内容不完整');
        }
      } catch (err) {
        toast('打开失败：' + err.message);
      }
    };
    reader.readAsText(file);
  }
  fileInput.addEventListener('change', () => { openFile(fileInput.files[0]); fileInput.value = ''; });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });

  async function exportDocPdf() {
    toast('正在生成 PDF…');
    await window.DocEditor.renderAll();
    const el = document.getElementById('paper');
    const canvas = await html2canvas(el, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      windowWidth: el.scrollWidth,
      scrollX: 0,
      scrollY: -window.scrollY
    });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'mm', 'a4');
    const pageW = 210, pageH = 297;
    const pxPerMm = canvas.width / pageW;
    const pagePxH = Math.floor(pageH * pxPerMm);
    let y = 0;
    let first = true;
    while (y < canvas.height) {
      const sliceH = Math.min(pagePxH, canvas.height - y);
      const tmp = document.createElement('canvas');
      tmp.width = canvas.width;
      tmp.height = sliceH;
      const tc = tmp.getContext('2d');
      tc.fillStyle = '#ffffff';
      tc.fillRect(0, 0, tmp.width, tmp.height);
      tc.drawImage(canvas, 0, y, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
      if (!first) pdf.addPage();
      pdf.addImage(tmp.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, sliceH / pxPerMm);
      y += sliceH;
      first = false;
    }
    pdf.save('文档-' + stamp() + '.pdf');
    toast('PDF 已导出');
  }

  function exportDrawPdf() {
    toast('正在生成 PDF…');
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pw = 297, ph = 210;
    const imgW = pw, imgH = pw / (1400 / 880);
    pdf.addImage(window.DrawingBoard.toDataURL(2), 'PNG', 0, (ph - imgH) / 2, imgW, imgH);
    pdf.save('绘图-' + stamp() + '.pdf');
    toast('PDF 已导出');
  }

  document.getElementById('btnPdf').addEventListener('click', async () => {
    if (!window.jspdf || !window.html2canvas) { toast('PDF 组件尚未加载完成，请稍候重试'); return; }
    try {
      if (activeTab === 'doc') await exportDocPdf();
      else exportDrawPdf();
    } catch (err) {
      console.error(err);
      toast('导出失败：' + err.message);
    }
  });

  let saveTimer = null;
  function autosave(tab) {
    const target = tab || activeTab;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        if (target === 'doc') localStorage.setItem('ddstudio_doc', window.DocEditor.getHTML());
        else localStorage.setItem('ddstudio_draw', JSON.stringify(window.DrawingBoard.getState()));
      } catch (e) { /* 超出本地存储上限时静默忽略 */ }
    }, 600);
  }
  window.DocEditor.setOnChange(autosave);
  window.DrawingBoard.setOnChange(autosave);

  function restore() {
    try {
      const docHtml = localStorage.getItem('ddstudio_doc');
      if (docHtml) window.DocEditor.setHTML(docHtml);
      const drawData = localStorage.getItem('ddstudio_draw');
      if (drawData) window.DrawingBoard.setState(JSON.parse(drawData));
      if (docHtml || drawData) toast('已恢复上次未保存的内容');
    } catch (e) {}
  }

  // 流程图已由内置的 flowchart.js 渲染，无需等待任何外部库
  restore();
  window.DocEditor.renderAll();

  window.App = { toast };
})();
