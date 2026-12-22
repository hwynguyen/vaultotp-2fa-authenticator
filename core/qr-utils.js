/**
 * VaultQR — High-reliability multi-scale offline QR code decoder & SVG QR generator.
 * Works in both Popup window (HTMLCanvasElement) and MV3 Service Worker (OffscreenCanvas).
 */
(function (root) {
  'use strict';

  function createCanvas2D(width, height) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return { canvas, ctx, width: w, height: h };
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return { canvas, ctx, width: w, height: h };
    }
    throw new Error('Môi trường hiện tại không hỗ trợ Canvas 2D để xử lý ảnh QR.');
  }

  function runJsQrOnCanvas(ctx, width, height) {
    const jsQR = root.jsQR;
    if (typeof jsQR !== 'function') {
      throw new Error('Chưa nạp thư viện giải mã jsQR.');
    }
    const imageData = ctx.getImageData(0, 0, width, height);
    const found = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth'
    });
    return found && found.data ? found.data.trim() : null;
  }

  /**
   * Draws source sub-rectangle onto a fresh canvas with a white quiet-zone border
   * so tight screenshots (e.g. Win+Shift+S cropped right up to black finder boxes) decode reliably.
   */
  function tryScanRegion(source, sx, sy, sw, sh, targetMaxDim, quietPad = 24) {
    if (sw < 24 || sh < 24) return null;
    const scale = Math.min(1, targetMaxDim / Math.max(sw, sh));
    const dw = Math.max(24, Math.round(sw * scale));
    const dh = Math.max(24, Math.round(sh * scale));
    const totalW = dw + quietPad * 2;
    const totalH = dh + quietPad * 2;

    const { ctx } = createCanvas2D(totalW, totalH);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, totalW, totalH);
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(source, sx, sy, sw, sh, quietPad, quietPad, dw, dh);

    return runJsQrOnCanvas(ctx, totalW, totalH);
  }

  /**
   * Multi-pass QR scanner:
   * Pass 1: Standard scaled full image + quiet zone (fast <30ms, catches 85% of QRs + tight crops)
   * Pass 2: High-res full image (up to 2600px, catches dense Google Authenticator migration QRs)
   * Pass 3: Upscaled 2x pass for tiny low-res QR thumbnails (<220px)
   * Pass 4: Overlapping viewport regions for small QRs inside full-screen webpage screenshots
   */
  function decodeQrFromBitmap(source) {
    const srcW = source.width || source.naturalWidth;
    const srcH = source.height || source.naturalHeight;
    if (!srcW || !srcH) {
      throw new Error('Không đọc được kích thước hình ảnh.');
    }

    // Pass 1: Balanced resolution with white quiet-zone border
    let decoded = tryScanRegion(source, 0, 0, srcW, srcH, 1200, 24);
    if (decoded) return decoded;

    // Pass 2: Full native resolution (up to 2600px) for dense migration QRs or small modules
    if (Math.max(srcW, srcH) > 1200) {
      decoded = tryScanRegion(source, 0, 0, srcW, srcH, 2600, 20);
      if (decoded) return decoded;
    }

    // Pass 3: Upscale tiny images (e.g. 120x120 QR image) with crisp nearest-neighbor
    if (Math.max(srcW, srcH) < 320) {
      const upW = srcW * 3 + 48;
      const upH = srcH * 3 + 48;
      const { ctx } = createCanvas2D(upW, upH);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, upW, upH);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(source, 24, 24, srcW * 3, srcH * 3);
      decoded = runJsQrOnCanvas(ctx, upW, upH);
      if (decoded) return decoded;
    }

    // Pass 4: For full-tab screenshots (w >= 700), scan center modal + overlapping 3x2 grid
    if (srcW >= 700 && srcH >= 450) {
      // Center 60% modal area (where 90% of 2FA setup modals appear)
      decoded = tryScanRegion(
        source,
        Math.round(srcW * 0.2),
        Math.round(srcH * 0.12),
        Math.round(srcW * 0.6),
        Math.round(srcH * 0.76),
        1400,
        24
      );
      if (decoded) return decoded;

      // Overlapping 3 cols x 2 rows tiles
      const cols = [0, 0.28, 0.52];
      const rows = [0, 0.38];
      const tileW = Math.round(srcW * 0.48);
      const tileH = Math.round(srcH * 0.62);

      for (const ry of rows) {
        for (const cx of cols) {
          decoded = tryScanRegion(
            source,
            Math.round(srcW * cx),
            Math.round(srcH * ry),
            tileW,
            tileH,
            1300,
            24
          );
          if (decoded) return decoded;
        }
      }
    }

    return null;
  }

  async function decodeQrFromBlob(blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      try {
        return decodeQrFromBitmap(bitmap);
      } finally {
        if (typeof bitmap.close === 'function') bitmap.close();
      }
    }
    // Fallback via HTMLImageElement
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        try {
          resolve(decodeQrFromBitmap(img));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Không thể đọc định dạng file ảnh này.'));
      };
      img.src = url;
    });
  }

  async function decodeQrFromDataUrl(dataUrl, cropRect = null) {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    try {
      if (cropRect && cropRect.width > 10 && cropRect.height > 10) {
        const sx = Math.max(0, Math.round(cropRect.x));
        const sy = Math.max(0, Math.round(cropRect.y));
        const sw = Math.min(bitmap.width - sx, Math.round(cropRect.width));
        const sh = Math.min(bitmap.height - sy, Math.round(cropRect.height));

        // Try native crop with quiet zone first, then 2x nearest-neighbor upscale if small
        let found = tryScanRegion(bitmap, sx, sy, sw, sh, 1600, 28);
        if (found) return found;

        if (Math.max(sw, sh) < 400) {
          const upW = sw * 2 + 56;
          const upH = sh * 2 + 56;
          const { ctx } = createCanvas2D(upW, upH);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, upW, upH);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(bitmap, sx, sy, sw, sh, 28, 28, sw * 2, sh * 2);
          found = runJsQrOnCanvas(ctx, upW, upH);
          if (found) return found;
        }
        return null;
      }
      return decodeQrFromBitmap(bitmap);
    } finally {
      if (typeof bitmap.close === 'function') bitmap.close();
    }
  }

  function renderQrSvg(text, cellSize = 5, margin = 16) {
    const qrcodeFn = root.qrcode;
    if (typeof qrcodeFn !== 'function') {
      throw new Error('Chưa nạp thư viện tạo mã QR.');
    }
    if (qrcodeFn.stringToBytesFuncs && qrcodeFn.stringToBytesFuncs['UTF-8']) {
      qrcodeFn.stringToBytes = qrcodeFn.stringToBytesFuncs['UTF-8'];
    }
    const qr = qrcodeFn(0, 'M');
    qr.addData(String(text));
    qr.make();
    return qr.createSvgTag({
      cellSize,
      margin,
      scalable: true
    });
  }

  const api = {
    decodeQrFromBitmap,
    decodeQrFromBlob,
    decodeQrFromDataUrl,
    renderQrSvg
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VaultQR = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
