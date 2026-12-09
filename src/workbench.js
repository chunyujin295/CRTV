(() => {
  'use strict';

  const { common, advanced, lcd, presets, presetState, isSame } = CrTvSettings;
  const root = document.getElementById('crt-review');
  const find = (selector) => root.querySelector(selector);
  const action = (name) => find(`[data-action="${name}"]`);
  const stage = find('.crt-stage');
  const picture = find('.crt-picture');
  const original = find('.crt-original');
  const effect = find('.crt-effect');
  const fileInput = find('.crt-file');
  const splitInput = find('.crt-split');
  const previewStatus = find('.crt-preview-status');
  const previewError = find('.crt-preview > .crt-error');
  const exportDialog = find('.crt-export');
  const exportFormat = find('.crt-format');
  const exportQuality = find('.crt-quality');
  const exportError = find('.crt-export-error');
  const exportStatus = find('.crt-export-status');
  const modeButtons = root.querySelectorAll('[data-mode]');
  const zoomButtons = root.querySelectorAll('[data-zoom]');
  const adjustButtons = root.querySelectorAll('[data-adjust-mode]');
  const adjustModes = find('.crt-adjust-modes');
  const commonPanel = find('#crt-common');
  const advancedPanel = find('#crt-advanced');
  const lcdPanel = find('#crt-lcd');
  const groupSelect = find('.crt-group-select');
  const groupPanels = find('.crt-group-panels');
  const controls = [];
  const candidates = new Map();
  const rendererContext = effect.getContext('bitmaprenderer');
  const fallbackContext = rendererContext ? null : effect.getContext('2d');
  const maxPixels = 32_000_000;
  const maxSide = 16_384;
  let state = presetState('monitor');
  let history = [state];
  let historyIndex = 0;
  let image = null;
  let imageRequest = 0;
  let importing = false;
  let worker;
  let requestSequence = 0;
  let previewVersion = 0;
  let previewFrame = 0;
  let pendingPreview = null;
  let pendingExport = null;
  let mode = 'split';
  let adjustMode = 'common';
  let zoom = 'fit';
  let split = 48;
  let dragPointer = null;

  for (const group of advanced) {
    groupSelect.add(new Option(group.label, group.id));
    const panel = document.createElement('div');
    panel.className = 'crt-controls';
    panel.dataset.controlGroup = group.id;
    groupPanels.append(panel);
    addControls(panel, group.controls);
  }
  addControls(commonPanel, common);
  addControls(lcdPanel, lcd);

  const presetButtons = Object.entries(presets).map(([id, preset]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = preset.label;
    button.dataset.preset = id;
    button.dataset.family = preset.family ?? 'crt';
    button.addEventListener('click', () => commit(presetState(id)));
    find('.crt-preset-list').append(button);
    return button;
  });

  function addControls(panel, definitions) {
    for (const { key, label, min, max, unit, options } of definitions) {
      const row = document.createElement('div');
      row.className = 'crt-control';
      const caption = document.createElement('div');
      caption.className = 'crt-control-caption';
      const name = document.createElement('label');
      const input = document.createElement(options ? 'select' : 'input');
      input.id = panel === lcdPanel && key === 'strength' ? 'crt-lcd-strength' : `crt-${key}`;
      name.htmlFor = input.id;
      name.textContent = label;
      caption.append(name);
      let output;
      if (options) {
        for (const [value, text] of Object.entries(options)) input.add(new Option(text, value));
      } else {
        input.type = 'range';
        input.min = min;
        input.max = max;
        output = document.createElement('output');
        output.setAttribute('for', input.id);
        caption.append(output);
        input.addEventListener('input', () => {
          state = { ...state, [key]: Number(input.value) };
          syncControls();
          refreshPreview();
        });
      }
      input.addEventListener('change', () => commit({ ...state, [key]: options ? input.value : Number(input.value) }));
      row.append(caption, input);
      panel.append(row);
      controls.push({ key, input, output, unit });
    }
  }

  function syncControls() {
    const adjusted = !isSame(state, presetState(state.preset));
    find('.crt-adjusted').hidden = !adjusted;
    action('reset').disabled = !adjusted;
    action('undo').disabled = historyIndex === 0;
    action('redo').disabled = historyIndex === history.length - 1;
    action('export').disabled = !image || importing || !worker;
    for (const { key, input, output, unit } of controls) {
      if (input.value !== String(state[key])) input.value = state[key];
      if (output && output.value !== `${state[key]}${unit}`) output.value = `${state[key]}${unit}`;
    }
    for (const button of presetButtons) button.setAttribute('aria-pressed', String(button.dataset.preset === state.preset));
    const description = find('.crt-preset-description');
    if (description.textContent !== presets[state.preset].description) description.textContent = presets[state.preset].description;
    syncAdjustmentPanels();
    syncPreviewLabels();
  }

  function syncAdjustmentPanels() {
    const isLcd = state.family === 'lcd';
    adjustModes.hidden = isLcd;
    commonPanel.hidden = isLcd || adjustMode !== 'common';
    advancedPanel.hidden = isLcd || adjustMode !== 'advanced';
    lcdPanel.hidden = !isLcd;
    for (const button of adjustButtons) button.setAttribute('aria-pressed', String(button.dataset.adjustMode === adjustMode));
  }

  function commit(next) {
    if (!isSame(next, history[historyIndex])) {
      history = [...history.slice(0, historyIndex + 1), next].slice(-100);
      historyIndex = history.length - 1;
    }
    const changed = !isSame(state, next);
    state = next;
    syncControls();
    if (changed) refreshPreview();
  }

  function stepHistory(offset) {
    const index = Math.max(0, Math.min(history.length - 1, historyIndex + offset));
    if (index === historyIndex && isSame(state, history[index])) return;
    historyIndex = index;
    state = history[index];
    syncControls();
    refreshPreview();
  }

  function showGroup() {
    for (const panel of groupPanels.children) panel.hidden = panel.dataset.controlGroup !== groupSelect.value;
  }

  function showMode(next) {
    mode = next;
    stage.dataset.previewMode = mode;
    syncPreviewLabels();
    find('.crt-split-label').hidden = !image || mode !== 'split';
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    setSplit(split);
  }

  function syncPreviewLabels() {
    const label = state.family === 'lcd' ? 'LCD 效果' : 'CRT 效果';
    const names = { original: '原图预览', split: `左侧原图，右侧 ${label}`, effect: `${label}预览` };
    picture.setAttribute('aria-label', names[mode]);
    if (effect.getAttribute('aria-label') !== `${label}图`) {
      effect.setAttribute('aria-label', `${label}图`);
      find('.crt-right').textContent = label;
      find('.crt-export-effect').textContent = `${label}图`;
    }
  }

  function setSplit(value) {
    split = Math.round(Math.max(0, Math.min(100, value)));
    picture.style.setProperty('--split', `${split}%`);
    splitInput.value = split;
    find('.crt-left').hidden = mode === 'split' && split < 19;
    find('.crt-right').hidden = mode === 'split' && split > 77;
  }

  function splitAt(event) {
    const bounds = picture.getBoundingClientRect();
    setSplit(100 * (event.clientX - bounds.left) / bounds.width);
  }

  function sizePicture() {
    if (!image) return;
    const scale = zoom === 'actual' ? 1 : Math.min(
      Math.max(1, stage.clientWidth - 36) / image.width,
      Math.max(1, stage.clientHeight - 36) / image.height
    );
    picture.style.setProperty('--art-width', `${Math.max(1, Math.floor(image.width * scale))}px`);
    picture.style.setProperty('--art-height', `${Math.max(1, Math.floor(image.height * scale))}px`);
  }

  function setZoom(next) {
    if (next === zoom || !image) return;
    zoom = next;
    for (const button of zoomButtons) button.setAttribute('aria-pressed', String(button.dataset.zoom === zoom));
    if (zoom === 'actual') stage.tabIndex = 0;
    else stage.removeAttribute('tabindex');
    sizePicture();
    stage.scrollTo((stage.scrollWidth - stage.clientWidth) / 2, (stage.scrollHeight - stage.clientHeight) / 2);
    if (!importing) previewStatus.textContent = zoom === 'actual' ? '正在生成 100% 预览…' : '';
    refreshPreview();
  }

  function showError(element, message = '') {
    element.textContent = message;
    element.hidden = !message;
  }

  function refreshPreview() {
    if (!worker || !image) return;
    previewVersion += 1;
    if (zoom === 'actual' && !importing) previewStatus.textContent = '正在生成 100% 预览…';
    queuePreview();
  }

  function queuePreview() {
    if (previewFrame || pendingPreview || !worker || !image) return;
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      if (!worker || !image) return;
      const id = ++requestSequence;
      pendingPreview = { id, version: previewVersion, zoom };
      worker.postMessage({ type: 'preview', id, imageId: image.id, settings: state, originalSize: zoom === 'actual' });
    });
  }

  function finishPreview(result) {
    const job = pendingPreview;
    if (!job || result.id !== job.id) {
      result.bitmap?.close();
      return;
    }
    pendingPreview = null;
    if (result.imageId === image?.id && job.zoom === zoom && !result.stale) {
      if (!importing && job.version === previewVersion) previewStatus.textContent = '';
      if (result.failed) {
        previewError.dataset.kind = 'render';
        showError(previewError, '生成预览失败。可以切回适应窗口后重试。');
      } else {
        if (previewError.dataset.kind === 'render') {
          delete previewError.dataset.kind;
          showError(previewError);
        }
        effect.width = result.bitmap.width;
        effect.height = result.bitmap.height;
        if (rendererContext) rendererContext.transferFromImageBitmap(result.bitmap);
        else {
          fallbackContext.drawImage(result.bitmap, 0, 0);
          result.bitmap.close();
        }
        picture.classList.remove('crt-frame-pending');
      }
    } else result.bitmap?.close();
    if (job.version < previewVersion) queuePreview();
  }

  function readType(bytes) {
    const text = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) return 'png';
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
    if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
    return '';
  }

  async function animated(file, bytes, type) {
    if (type === 'webp') return String.fromCharCode(...bytes.subarray(12, 16)) === 'VP8X' && Boolean(bytes[20] & 2);
    if (type !== 'png') return false;
    for (let offset = 8; offset + 12 <= file.size;) {
      const chunk = await file.slice(offset, offset + 8).arrayBuffer();
      const name = String.fromCharCode(...new Uint8Array(chunk, 4));
      if (name === 'acTL') return true;
      if (name === 'IDAT' || name === 'IEND') return false;
      offset += 12 + new DataView(chunk).getUint32(0);
    }
    return false;
  }

  function finishImport(id, message = '') {
    if (id !== imageRequest) return;
    importing = false;
    previewStatus.textContent = '';
    delete previewError.dataset.kind;
    showError(previewError, message);
    syncControls();
  }

  async function importFile(file) {
    if (!file || !worker || exportDialog.open) return;
    const id = ++imageRequest;
    importing = true;
    showError(previewError);
    previewStatus.textContent = '正在读取图片…';
    syncControls();
    let bitmap;
    let url;
    try {
      const header = new Uint8Array(await file.slice(0, 21).arrayBuffer());
      const type = readType(header);
      if (!type) {
        finishImport(id, '无法识别图片。请选择可正常打开的 PNG、JPEG 或 WebP。');
        return;
      }
      if (await animated(file, header, type)) {
        finishImport(id, '请选择静态图片。动画 PNG 和 WebP 暂不支持。');
        return;
      }
      bitmap = await createImageBitmap(file);
      if (id !== imageRequest) return;
      const { width, height } = bitmap;
      if (width > maxSide || height > maxSide || width * height > maxPixels) {
        finishImport(id, '图片尺寸超限。请选择最长边不超过 16,384 像素、总像素不超过 3,200 万的图片。');
        return;
      }
      url = URL.createObjectURL(file);
      candidates.set(id, { id, name: file.name, url, width, height });
      worker.postMessage({ type: 'source', id, imageId: id, bitmap }, [bitmap]);
      bitmap = undefined;
    } catch {
      if (url) URL.revokeObjectURL(url);
      candidates.delete(id);
      finishImport(id, '无法读取这张图片。请检查文件或换一张图片。');
    } finally {
      bitmap?.close();
    }
  }

  function acceptImage(result) {
    const candidate = candidates.get(result.id);
    if (!candidate) return;
    candidates.delete(result.id);
    if (result.failed) {
      URL.revokeObjectURL(candidate.url);
      finishImport(result.id, '无法准备这张图片。请尝试尺寸较小的图片。');
      return;
    }
    const previous = image;
    image = candidate;
    original.src = image.url;
    if (previous) URL.revokeObjectURL(previous.url);
    picture.classList.add('crt-frame-pending');
    picture.hidden = false;
    find('.crt-empty').hidden = true;
    find('.crt-name').textContent = image.name;
    find('.crt-name').title = image.name;
    find('.crt-size').textContent = `${image.width} × ${image.height}`;
    find('.crt-export-size').textContent = `${image.width} × ${image.height} px`;
    for (const button of [...modeButtons, ...zoomButtons]) button.disabled = false;
    history = [state];
    historyIndex = 0;
    finishImport(result.id);
    syncControls();
    showMode(mode);
    if (zoom === 'actual') setZoom('fit');
    sizePicture();
    if (!importing) previewStatus.textContent = '正在生成预览…';
    refreshPreview();
  }

  function updateExportFormat() {
    const jpeg = exportFormat.value === 'jpeg';
    find('.crt-quality-field').hidden = !jpeg;
    find('.crt-export-note').textContent = jpeg ? 'JPEG 使用黑色填充透明区域。' : 'PNG 保留透明区域。';
  }

  function setExportBusy(busy) {
    action('save').disabled = busy;
    action('close-export').disabled = busy;
    exportFormat.disabled = busy;
    exportQuality.disabled = busy;
    exportStatus.textContent = busy ? '正在渲染原尺寸图片…' : '';
  }

  function saveImage() {
    if (!image || !worker || pendingExport || importing) return;
    const jpeg = exportFormat.value === 'jpeg';
    const base = image.name.replace(/\.[^.]+$/, '') || 'image';
    const id = ++requestSequence;
    pendingExport = { id, filename: `${base}-${state.family}.${jpeg ? 'jpg' : 'png'}` };
    showError(exportError);
    setExportBusy(true);
    worker.postMessage({
      type: 'export', id, imageId: image.id, settings: state, originalSize: true,
      mime: jpeg ? 'image/jpeg' : 'image/png', quality: Number(exportQuality.value) / 100
    });
  }

  function finishExport(result) {
    if (pendingExport?.id !== result.id) return;
    const { filename } = pendingExport;
    pendingExport = null;
    setExportBusy(false);
    if (!result.blob) {
      showError(exportError, '生成文件失败。请重试，或选择另一种导出格式。');
      return;
    }
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    exportDialog.close();
    previewStatus.textContent = `已生成 ${filename}`;
  }

  function rendererFailed() {
    worker?.terminate();
    worker = null;
    pendingPreview = null;
    pendingExport = null;
    for (const candidate of candidates.values()) URL.revokeObjectURL(candidate.url);
    candidates.clear();
    importing = false;
    previewStatus.textContent = '';
    showError(previewError, '无法运行图片处理器。请用新版 Chrome 或 Edge 重新打开页面。');
    if (exportDialog.open) {
      setExportBusy(false);
      action('save').disabled = true;
      showError(exportError, '图片处理器已停止，请重新打开页面。');
    }
    action('import').disabled = true;
    action('pick').disabled = true;
    syncControls();
  }

  for (const button of modeButtons) button.addEventListener('click', () => showMode(button.dataset.mode));
  for (const button of zoomButtons) button.addEventListener('click', () => setZoom(button.dataset.zoom));
  for (const button of adjustButtons) {
    button.addEventListener('click', () => {
      adjustMode = button.dataset.adjustMode;
      syncAdjustmentPanels();
    });
  }
  groupSelect.addEventListener('change', showGroup);
  splitInput.addEventListener('input', () => setSplit(Number(splitInput.value)));
  picture.addEventListener('pointerdown', (event) => {
    if (mode !== 'split' || picture.classList.contains('crt-frame-pending') || event.button !== 0) return;
    dragPointer = event.pointerId;
    picture.setPointerCapture(dragPointer);
    splitAt(event);
  });
  picture.addEventListener('pointermove', (event) => {
    if (dragPointer === event.pointerId) splitAt(event);
  });
  picture.addEventListener('lostpointercapture', () => { dragPointer = null; });
  action('reset').addEventListener('click', () => commit(presetState(state.preset)));
  action('undo').addEventListener('click', () => stepHistory(-1));
  action('redo').addEventListener('click', () => stepHistory(1));
  root.addEventListener('keydown', (event) => {
    if (exportDialog.open || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    stepHistory(key === 'y' || event.shiftKey ? 1 : -1);
  });
  action('import').addEventListener('click', () => fileInput.click());
  action('pick').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    importFile(fileInput.files[0]);
    fileInput.value = '';
  });
  window.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const overStage = stage.contains(event.target) && !exportDialog.open && Boolean(worker);
    stage.classList.toggle('crt-drop-target', overStage);
    event.dataTransfer.dropEffect = overStage ? 'copy' : 'none';
  });
  stage.addEventListener('dragleave', (event) => {
    if (!stage.contains(event.relatedTarget)) stage.classList.remove('crt-drop-target');
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    stage.classList.remove('crt-drop-target');
    if (stage.contains(event.target)) importFile(event.dataTransfer.files[0]);
  });
  action('export').addEventListener('click', () => {
    showError(exportError);
    exportDialog.showModal();
  });
  action('close-export').addEventListener('click', () => exportDialog.close());
  action('save').addEventListener('click', saveImage);
  exportDialog.addEventListener('cancel', (event) => {
    if (pendingExport) event.preventDefault();
  });
  exportFormat.addEventListener('change', updateExportFormat);
  exportQuality.addEventListener('input', () => {
    find('.crt-quality-field output').value = `${exportQuality.value}%`;
  });
  new ResizeObserver(sizePicture).observe(stage);

  try {
    if (!window.OffscreenCanvas || !window.createImageBitmap || (!rendererContext && !fallbackContext)) throw new Error('Canvas unavailable');
    worker = createCrTvRenderer();
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'source') acceptImage(data);
      if (data.type === 'preview') finishPreview(data);
      if (data.type === 'export') finishExport(data);
    });
    worker.addEventListener('error', rendererFailed);
  } catch {
    rendererFailed();
  }
  showGroup();
  syncControls();
})();
