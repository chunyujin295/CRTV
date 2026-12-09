const CrTvSettings = (() => {
  const range = (key, label, min = 0, max = 100, unit = '') => ({ key, label, min, max, unit });
  const choice = (key, label, options) => ({ key, label, options });
  const common = [
    range('strength', '总强度', 0, 100, '%'), range('scanlines', '扫描线'), range('rgb', 'RGB 色偏'),
    range('glow', '荧光辉光'), range('curvature', '屏幕弧面'), range('noise', '信号干扰'), range('vignette', '暗角')
  ];
  const advanced = [
    { id: 'scan', label: '扫描和点阵', controls: [
      range('scanCount', '扫描线条数', 45, 180, ' 条'), range('scanWidth', '扫描线宽度', 8, 88, '%'),
      choice('mask', '荧光粉布局', { none: '关闭', stripes: 'RGB 条纹', dots: '荫罩点阵' }),
      range('maskAmount', '点阵强度'), range('maskDensity', '点阵密度')
    ] },
    { id: 'color', label: '颜色和辉光', controls: [
      range('brightness', '亮度', -50, 50), range('contrast', '对比度', -50, 50),
      range('saturation', '饱和度', 0, 160, '%'),
      choice('phosphor', '荧光色', { color: '彩色', green: '绿磷', amber: '琥珀', gray: '灰度' }),
      range('glowRadius', '辉光范围')
    ] },
    { id: 'screen', label: '弧面和暗角', controls: [
      range('curveX', '横向弧度', 0, 150, '%'), range('curveY', '纵向弧度', 0, 150, '%'),
      range('vignetteArea', '暗角范围')
    ] },
    { id: 'signal', label: '信号', controls: [
      range('rgbAngle', '色偏方向', -180, 180, '°'), range('grain', '颗粒强度'),
      range('jitter', '行抖动'), range('sync', '同步干扰')
    ] }
  ];
  const lcdControls = [
    range('lcdResolution', '长边像素数', 24, 180, ' px'),
    range('lcdThreshold', '明暗阈值', 0, 100, '%'),
    range('lcdDither', '抖动强度', 0, 100, '%'),
    range('lcdGap', '像素间隙', 0, 40, '%')
  ];
  const lcd = [common[0], ...lcdControls];
  const parameters = [...common, ...advanced.flatMap((group) => group.controls), ...lcdControls];
  const defaults = {
    strength: 100, scanlines: 47, rgb: 34, glow: 37, curvature: 23, noise: 17, vignette: 35,
    scanCount: 115, scanWidth: 42, mask: 'none', maskAmount: 50, maskDensity: 52,
    brightness: 0, contrast: 0, saturation: 100, phosphor: 'color', glowRadius: 35,
    curveX: 100, curveY: 100, vignetteArea: 36, rgbAngle: 0, grain: 50, jitter: 44, sync: 0,
    lcdResolution: 84, lcdThreshold: 52, lcdDither: 47, lcdGap: 14
  };
  const presets = {
    soft: { label: '轻微 CRT', description: '淡扫描线 · 轻暗角', values: {
      scanlines: 21, rgb: 10, glow: 16, curvature: 7, noise: 5, vignette: 17, scanCount: 131
    } },
    monitor: { label: '彩色显示器', description: '均衡彩边 · 清晰扫描线', values: {} },
    tv: { label: '老式彩电', description: '强辉光 · 弧面 · 模拟颗粒', values: {
      scanlines: 78, rgb: 61, glow: 66, curvature: 67, noise: 56, vignette: 66,
      scanCount: 103, scanWidth: 49, glowRadius: 48, sync: 18
    } },
    arcade: { label: '街机屏', description: '粗扫描线 · RGB 条纹 · 高对比', values: {
      scanlines: 75, rgb: 16, glow: 32, curvature: 28, noise: 4, vignette: 36, scanCount: 84, scanWidth: 64,
      mask: 'stripes', maskAmount: 76, maskDensity: 48, contrast: 25, saturation: 130
    } },
    broadcast: { label: '广播监视器', description: '细扫描线 · 低色偏 · 平直画面', values: {
      scanlines: 39, rgb: 6, glow: 14, curvature: 2, noise: 3, vignette: 15, scanCount: 163, scanWidth: 22,
      mask: 'dots', maskAmount: 34, maskDensity: 78, contrast: 12, glowRadius: 18
    } },
    green: { label: '绿磷单色', description: '绿色荧光 · 高亮轮廓', values: {
      scanlines: 50, rgb: 0, glow: 52, curvature: 20, noise: 8, vignette: 43, scanCount: 112, scanWidth: 56,
      contrast: 20, phosphor: 'green', glowRadius: 42
    } },
    amber: { label: '琥珀单色', description: '暖琥珀色 · 柔和辉光', values: {
      scanlines: 41, rgb: 0, glow: 57, curvature: 17, noise: 8, vignette: 40, scanCount: 95, scanWidth: 51,
      brightness: 4, contrast: 14, phosphor: 'amber', glowRadius: 52
    } },
    weak: { label: '弱信号', description: '强颗粒 · 行错位 · 同步干扰带', values: {
      scanlines: 54, rgb: 60, glow: 26, curvature: 32, noise: 96, vignette: 51, scanCount: 100,
      brightness: -7, saturation: 69, rgbAngle: 9, grain: 86, jitter: 91, sync: 86
    } },
    lcdGray: { family: 'lcd', label: '灰绿点阵 LCD', description: '灰绿反射屏 · 深色方形像素', values: {} }
  };
  const presetState = (name) => ({ preset: name, family: presets[name].family ?? 'crt', ...defaults, ...presets[name].values });
  const isSame = (left, right) => left.preset === right.preset && parameters.every(({ key }) => left[key] === right[key]);
  return { common, advanced, lcd, presets, presetState, isSame };
})();
