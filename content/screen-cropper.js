/**
 * VaultOTP Screen Region QR Cropper — Injected on-demand via activeTab + scripting.
 * Lets the user drag-select any QR code on the current webpage and auto-copies the new 2FA code.
 */
(function () {
  'use strict';

  const EXISTING_ID = '__vaultotp_crop_overlay__';
  const existing = document.getElementById(EXISTING_ID);
  if (existing) {
    existing.remove();
  }

  function showPageToast(message, isError = false, subText = '') {
    const oldToast = document.getElementById('__vaultotp_page_toast__');
    if (oldToast) oldToast.remove();

    const toast = document.createElement('div');
    toast.id = '__vaultotp_page_toast__';
    Object.assign(toast.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      zIndex: '2147483647',
      maxWidth: '360px',
      padding: '14px 18px',
      borderRadius: '12px',
      background: isError ? '#1F1215' : '#0F172A',
      color: '#FFFFFF',
      border: isError ? '1px solid rgba(239, 68, 68, 0.5)' : '1px solid rgba(16, 185, 129, 0.45)',
      boxShadow: '0 16px 36px rgba(0, 0, 0, 0.35)',
      fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
      fontSize: '13.5px',
      lineHeight: '1.45',
      display: 'flex',
      alignItems: 'flex-start',
      gap: '11px',
      transition: 'opacity 0.25s ease, transform 0.25s ease',
      opacity: '0',
      transform: 'translateY(-8px)'
    });

    const dot = document.createElement('div');
    Object.assign(dot.style, {
      width: '10px',
      height: '10px',
      borderRadius: '50%',
      marginTop: '5px',
      flexShrink: '0',
      background: isError ? '#EF4444' : '#10B981',
      boxShadow: isError ? '0 0 0 4px rgba(239,68,68,0.2)' : '0 0 0 4px rgba(16,185,129,0.2)'
    });

    const textWrap = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.style.fontWeight = '600';
    titleEl.textContent = message;
    textWrap.appendChild(titleEl);

    if (subText) {
      const subEl = document.createElement('div');
      Object.assign(subEl.style, {
        marginTop: '3px',
        fontSize: '12.5px',
        color: '#94A3B8',
        fontVariantNumeric: 'tabular-nums'
      });
      subEl.textContent = subText;
      textWrap.appendChild(subEl);
    }

    toast.appendChild(dot);
    toast.appendChild(textWrap);
    document.documentElement.appendChild(toast);

    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-8px)';
      setTimeout(() => toast.remove(), 260);
    }, 4500);
  }

  const overlay = document.createElement('div');
  overlay.id = EXISTING_ID;
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483646',
    cursor: 'crosshair',
    userSelect: 'none',
    background: 'rgba(15, 23, 42, 0.35)',
    fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
  });

  const banner = document.createElement('div');
  Object.assign(banner.style, {
    position: 'fixed',
    top: '18px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '10px 18px',
    borderRadius: '999px',
    background: '#0F172A',
    color: '#F8FAFC',
    border: '1px solid rgba(16, 185, 129, 0.5)',
    boxShadow: '0 10px 25px rgba(0, 0, 0, 0.3)',
    fontSize: '13px',
    fontWeight: '500',
    pointerEvents: 'none',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    whiteSpace: 'nowrap'
  });
  banner.textContent = 'Kéo chuột khoanh vùng mã QR trên màn hình  •  Nhấn ESC để hủy';

  const selectionBox = document.createElement('div');
  Object.assign(selectionBox.style, {
    position: 'fixed',
    display: 'none',
    border: '2px solid #10B981',
    borderRadius: '8px',
    boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.52)',
    pointerEvents: 'none'
  });

  overlay.appendChild(selectionBox);
  overlay.appendChild(banner);
  document.documentElement.appendChild(overlay);

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let rect = null;

  function cleanup() {
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
    }
  }

  window.addEventListener('keydown', onKeyDown, true);

  overlay.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    overlay.style.background = 'transparent';
    selectionBox.style.display = 'block';
    selectionBox.style.left = `${startX}px`;
    selectionBox.style.top = `${startY}px`;
    selectionBox.style.width = '0px';
    selectionBox.style.height = '0px';
  });

  overlay.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);
    rect = { x, y, width: w, height: h };
    selectionBox.style.left = `${x}px`;
    selectionBox.style.top = `${y}px`;
    selectionBox.style.width = `${w}px`;
    selectionBox.style.height = `${h}px`;
  });

  overlay.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    const chosen = rect;
    cleanup();

    if (!chosen || chosen.width < 24 || chosen.height < 24) {
      showPageToast('Vùng chọn quá nhỏ', true, 'Hãy kéo khung bao trọn mã QR để quét.');
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    // Wait two frames so the dark overlay disappears completely before screenshot capture
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          chrome.runtime.sendMessage(
            {
              type: 'CAPTURE_AND_DECODE_CROP',
              cropRect: {
                x: Math.max(0, (chosen.x - 10) * dpr),
                y: Math.max(0, (chosen.y - 10) * dpr),
                width: (chosen.width + 20) * dpr,
                height: (chosen.height + 20) * dpr
              }
            },
            (res) => {
              if (chrome.runtime.lastError || !res) {
                showPageToast('Không thể chụp vùng màn hình', true, 'Hãy mở lại tiện ích và thử nút Quét nhanh.');
                return;
              }
              if (!res.ok) {
                showPageToast(res.error || 'Không tìm thấy mã QR', true, 'Hãy đảm bảo mã QR hiển thị rõ nét trên màn hình.');
                return;
              }
              if (res.firstCode && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(res.firstCode).catch(() => {});
              }
              const sub = res.firstCode
                ? `Mã hiện tại: ${res.formattedCode} (Đã sao chép vào bộ nhớ tạm!)`
                : `Tổng cộng ${res.added} tài khoản mới đã được lưu.`;
              showPageToast(res.message || 'Đã thêm mã xác thực 2FA!', false, sub);
            }
          );
        }, 45);
      });
    });
  });
})();
