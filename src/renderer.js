function createCrTvRenderer() {
  // A Blob worker also runs when the application is opened directly from disk.
  const entry = `(${runCrTvRenderer.toString()})();`;
  const url = URL.createObjectURL(new Blob([entry], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url);
    const release = () => URL.revokeObjectURL(url);
    worker.addEventListener('message', release, { once: true });
    worker.addEventListener('error', release, { once: true });
    return worker;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function runCrTvRenderer() {
  const previewEdge = 960;
  const tints = { green: [0.30, 1, 0.47], amber: [1, 0.71, 0.32], gray: [1, 1, 1] };
  const lcdBackground = [155, 170, 153];
  const lcdInk = [39, 55, 46];
  const bayer4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  let current;

  function readSource(bitmap, width, height) {
    const surface = new OffscreenCanvas(width, height);
    const context = surface.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    surface.width = 0;
    return { data, width, height };
  }

  function makeHighlights(source) {
    const { data, width, height } = source;
    const surface = new OffscreenCanvas(width, height);
    const context = surface.getContext('2d');
    const output = context.createImageData(width, height);
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      const strength = Math.max(0, (luma - 112) / 143) * data[i + 3] / 255;
      output.data[i] = data[i] * strength;
      output.data[i + 1] = data[i + 1] * strength;
      output.data[i + 2] = data[i + 2] * strength;
      output.data[i + 3] = 255;
    }
    context.putImageData(output, 0, 0);
    return surface;
  }

  function setImage(bitmap, imageId) {
    try {
      const scale = Math.min(1, previewEdge / Math.max(bitmap.width, bitmap.height));
      const preview = readSource(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      const highlights = makeHighlights(preview);
      current?.bitmap.close();
      current = { imageId, bitmap, preview, highlights, glowCache: null };
    } catch (error) {
      bitmap.close();
      throw error;
    }
  }

  function getGlow(image, range) {
    if (image.glowCache?.range === range) return image.glowCache;
    const { width, height } = image.preview;
    const surface = new OffscreenCanvas(width, height);
    const context = surface.getContext('2d', { willReadFrequently: true });
    context.filter = `blur(${Math.min(width, height) * (0.002 + range * 0.00031)}px)`;
    context.drawImage(image.highlights, 0, 0);
    const data = context.getImageData(0, 0, width, height).data;
    surface.width = 0;
    image.glowCache = { data, width, height, range };
    return image.glowCache;
  }

  function readChannel(data, width, height, x, y, channel) {
    x = Math.max(0, Math.min(x, width - 1));
    y = Math.max(0, Math.min(y, height - 1));
    const column = Math.floor(x);
    const row = Math.floor(y);
    const dx = x - column;
    const dy = y - row;
    const index = (row * width + column) * 4 + channel;
    const top = dx ? data[index] + (data[index + 4] - data[index]) * dx : data[index];
    if (!dy) return top;
    const below = index + width * 4;
    const bottom = dx ? data[below] + (data[below + 4] - data[below]) * dx : data[below];
    return top + (bottom - top) * dy;
  }

  function randomSample(x, y) {
    const seed = Math.imul(x + 149, 374761393) + Math.imul(y + 67, 668265263);
    return (Math.imul(seed ^ (seed >>> 13), 1274126177) >>> 16) / 65535 - 0.5;
  }

  function lcdPixels(bitmap, settings) {
    const scale = Math.min(1, settings.lcdResolution / Math.max(bitmap.width, bitmap.height));
    const columns = Math.max(1, Math.round(bitmap.width * scale));
    const rows = Math.max(1, Math.round(bitmap.height * scale));
    const { data } = readSource(bitmap, columns, rows);
    const active = new Uint8Array(columns * rows);
    const threshold = settings.lcdThreshold / 100;
    const dither = settings.lcdDither / 100 * 0.72 * Math.min(1, 2 * Math.min(threshold, 1 - threshold));
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const cell = row * columns + column;
        const i = cell * 4;
        const alpha = data[i + 3] / 255;
        const luma = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        const light = 1 - alpha + alpha * luma;
        const pattern = (bayer4[(row % 4) * 4 + column % 4] + 0.5) / 16 - 0.5;
        active[cell] = threshold > 0 && light <= threshold + dither * pattern;
      }
    }
    return { active, columns, rows };
  }

  function lcdAxis(length, cells, gap) {
    const indices = new Uint16Array(length);
    const coverage = new Float32Array(length);
    const shade = new Float32Array(length);
    const step = cells / length;
    for (let position = 0; position < length; position++) {
      const center = (position + 0.5) * step;
      indices[position] = Math.floor(center);
      const fraction = center - indices[position];
      const edge = Math.min(fraction, 1 - fraction);
      coverage[position] = gap ? Math.max(0, Math.min(1, (edge - gap) / step + 0.5)) : 1;
      shade[position] = ((position + 0.5) * 2 / length - 1) ** 2;
    }
    return { indices, coverage, shade };
  }

  function paintLcd(context, bitmap, data, width, height, settings, strength) {
    const { active, columns, rows } = lcdPixels(bitmap, settings);
    const gap = settings.lcdGap / 200;
    const xAxis = lcdAxis(width, columns, gap);
    const yAxis = lcdAxis(height, rows, gap);
    const rowsPerStrip = Math.max(1, Math.floor(393216 / width));
    const strip = context.createImageData(width, Math.min(height, rowsPerStrip));
    const pixels = strip.data;
    const [red, green, blue] = lcdBackground;
    const redInk = red - lcdInk[0];
    const greenInk = green - lcdInk[1];
    const blueInk = blue - lcdInk[2];

    for (let top = 0; top < height; top += strip.height) {
      const end = Math.min(height, top + strip.height);
      for (let y = top; y < end; y++) {
        const gridRow = yAxis.indices[y] * columns;
        const coverageY = yAxis.coverage[y];
        for (let x = 0; x < width; x++) {
          const original = (y * width + x) * 4;
          const output = ((y - top) * width + x) * 4;
          const coverage = active[gridRow + xAxis.indices[x]] * coverageY * xAxis.coverage[x];
          const shade = 1 - 0.025 * (xAxis.shade[x] + yAxis.shade[y]);
          pixels[output] = data[original] * (1 - strength) + (red - redInk * coverage) * shade * strength;
          pixels[output + 1] = data[original + 1] * (1 - strength) + (green - greenInk * coverage) * shade * strength;
          pixels[output + 2] = data[original + 2] * (1 - strength) + (blue - blueInk * coverage) * shade * strength;
          pixels[output + 3] = data[original + 3];
        }
      }
      context.putImageData(strip, 0, top, 0, 0, width, end - top);
    }
  }

  function render(image, settings, originalSize) {
    const { bitmap, preview } = image;
    const width = originalSize ? bitmap.width : preview.width;
    const height = originalSize ? bitmap.height : preview.height;
    const output = new OffscreenCanvas(width, height);
    const context = output.getContext('2d');
    const strength = settings.strength / 100;
    const tint = tints[settings.phosphor];
    const hasMask = settings.mask !== 'none' && settings.maskAmount > 0;
    if (!strength || !(settings.family === 'lcd' || settings.scanlines || settings.rgb || settings.glow ||
      settings.curvature || settings.noise || settings.vignette || settings.brightness || settings.contrast ||
      settings.saturation !== 100 || tint || hasMask)) {
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, width, height);
      return output;
    }

    const data = width === preview.width && height === preview.height
      ? preview.data
      : readSource(bitmap, width, height).data;
    if (settings.family === 'lcd') {
      paintLcd(context, bitmap, data, width, height, settings, strength);
      return output;
    }
    const master = strength / 100;
    const shortEdge = Math.min(width, height);
    const scan = settings.scanlines * master;
    const scanWidth = 0.55 + (100 - settings.scanWidth) / 40;
    const period = Math.max(2, height / settings.scanCount);
    const angle = settings.rgbAngle * Math.PI / 180;
    const offset = settings.rgb * master * shortEdge * 0.013;
    const offsetX = offset * Math.cos(angle);
    const offsetY = offset * Math.sin(angle);
    const glow = settings.glow * master * 1.16;
    const glowing = glow ? getGlow(image, settings.glowRadius) : null;
    const glowScaleX = (preview.width - 1) / Math.max(1, width - 1);
    const glowScaleY = (preview.height - 1) / Math.max(1, height - 1);
    const curveX = settings.curvature * master * settings.curveX * 0.0013;
    const curveY = settings.curvature * master * settings.curveY * 0.0013;
    const vignette = settings.vignette * master;
    const vignetteStart = 0.60 * (1 - settings.vignetteArea / 100);
    const noise = settings.noise * master;
    const grainAmount = noise * settings.grain * 0.02;
    const jitterAmount = noise * settings.jitter / 44;
    const syncAmount = noise * settings.sync / 100;
    const saturation = 1 + (settings.saturation - 100) * master;
    const contrast = 1 + settings.contrast * master;
    const lift = settings.brightness * strength * 1.6 + 128 * (1 - contrast);
    const maskAmount = hasMask ? settings.maskAmount * master : 0;
    const maskPitch = Math.max(3, shortEdge * (0.021 - settings.maskDensity * 0.00015));
    const maskShade = 1 - maskAmount * 0.54;
    const halfWidth = Math.max(1, (width - 1) / 2);
    const halfHeight = Math.max(1, (height - 1) / 2);
    const noiseScaleX = preview.width / width;
    const noiseScaleY = preview.height / height;
    const rowsPerStrip = Math.max(1, Math.floor(393216 / width));
    const strip = context.createImageData(width, Math.min(height, rowsPerStrip));
    const pixels = strip.data;

    function sample(x, y, channel) {
      const color = readChannel(data, width, height, x, y, channel);
      if (!glowing) return color;
      return color + glow * readChannel(glowing.data, glowing.width, glowing.height, x * glowScaleX, y * glowScaleY, channel);
    }

    for (let top = 0; top < height; top += strip.height) {
      const end = Math.min(height, top + strip.height);
      for (let y = top; y < end; y++) {
        const ny = height === 1 ? 0 : y / halfHeight - 1;
        const v = y / height;
        const noiseY = Math.floor(y * noiseScaleY);
        const noiseRow = noise ? randomSample(0, noiseY) : 0;
        const band = syncAmount * (
          Math.max(0, 1 - Math.abs(v - 0.63) / 0.032) - 0.5 * Math.max(0, 1 - Math.abs(v - 0.23) / 0.017)
        );
        const jitter = (noiseRow > 0.37 ? randomSample(9, noiseY) * jitterAmount * halfWidth * 0.062 : 0) + band * halfWidth * 0.14;
        const line = 1 - scan * 0.69 * (0.5 + 0.5 * Math.cos(2 * Math.PI * y / period)) ** scanWidth;
        const maskRow = y / (maskPitch * 0.65);
        const stagger = settings.mask === 'dots' && Math.floor(maskRow) % 2 ? 0.5 : 0;
        const maskRowShade = settings.mask === 'dots' ? 1 - maskAmount * 0.34 * Math.abs(2 * (maskRow % 1) - 1) : 1;

        for (let x = 0; x < width; x++) {
          const nx = width === 1 ? 0 : x / halfWidth - 1;
          const radius = nx * nx + ny * ny;
          const sx = width === 1 ? 0 : (nx * (1 + curveX * radius) + 1) * halfWidth + jitter;
          const sy = height === 1 ? 0 : (ny * (1 + curveY * radius) + 1) * halfHeight;
          const index = ((y - top) * width + x) * 4;
          if (sx < -0.001 || sx > width - 0.999 || sy < -0.001 || sy > height - 0.999) {
            pixels[index] = pixels[index + 1] = pixels[index + 2] = 0;
            pixels[index + 3] = 255;
            continue;
          }

          const corners = Math.max(0, radius / 2 - vignetteStart) / (1 - vignetteStart);
          const exposure = line * maskRowShade * (1 - 0.85 * vignette * corners ** 1.45);
          const grain = (grainAmount ? (randomSample(Math.floor(x * noiseScaleX), noiseY) * 51 + noiseRow * 19) * grainAmount : 0) + 65 * band;
          let red = sample(sx - offsetX, sy - offsetY, 0);
          let green = sample(sx, sy, 1);
          let blue = sample(sx + offsetX, sy + offsetY, 2);
          if (saturation !== 1 || tint) {
            const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
            red = luma + (red - luma) * saturation;
            green = luma + (green - luma) * saturation;
            blue = luma + (blue - luma) * saturation;
            if (tint) {
              red += (luma * tint[0] - red) * strength;
              green += (luma * tint[1] - green) * strength;
              blue += (luma * tint[2] - blue) * strength;
            }
          }
          const stripe = maskAmount ? Math.floor(((x / maskPitch + stagger) % 1) * 3) : -1;
          pixels[index] = (red * contrast + lift) * exposure * (stripe === 0 ? 1 : maskShade) + grain;
          pixels[index + 1] = (green * contrast + lift) * exposure * (stripe === 1 ? 1 : maskShade) + grain;
          pixels[index + 2] = (blue * contrast + lift) * exposure * (stripe === 2 ? 1 : maskShade) + grain;
          pixels[index + 3] = readChannel(data, width, height, sx, sy, 3);
        }
      }
      context.putImageData(strip, 0, top, 0, 0, width, end - top);
    }
    return output;
  }

  self.addEventListener('message', async ({ data: request }) => {
    const { type, id, imageId } = request;
    try {
      if (type === 'source') {
        setImage(request.bitmap, imageId);
        self.postMessage({ type, id, imageId });
        return;
      }
      if (current?.imageId !== imageId) {
        self.postMessage({ type, id, imageId, stale: true });
        return;
      }
      const surface = render(current, request.settings, request.originalSize);
      if (type === 'preview') {
        const bitmap = surface.transferToImageBitmap();
        self.postMessage({ type, id, imageId, bitmap }, [bitmap]);
      } else if (type === 'export') {
        if (request.mime === 'image/jpeg') {
          const context = surface.getContext('2d');
          context.globalCompositeOperation = 'destination-over';
          context.fillStyle = '#000';
          context.fillRect(0, 0, surface.width, surface.height);
        }
        const blob = await surface.convertToBlob({ type: request.mime, quality: request.quality });
        if (blob.type !== request.mime) throw new Error('Unexpected encoder format');
        self.postMessage({ type, id, imageId, blob });
      }
    } catch {
      self.postMessage({ type, id, imageId, failed: true });
    }
  });
  self.postMessage({ type: 'ready' });
}
