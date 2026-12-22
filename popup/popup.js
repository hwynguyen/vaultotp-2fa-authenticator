/**
 * VaultOTP Popup & Standalone Controller
 * High-performance DOM updates (zero 1s-tick reflows), 1-click Copy, Smart Domain Match & Page Auto-fill.
 */
(function () {
  'use strict';

  const OTP = window.VaultOTP;
  const Vault = window.VaultCrypto;
  const QR = window.VaultQR;

  const urlParams = new URLSearchParams(window.location.search);
  const isStandalone = urlParams.get('standalone') === '1';
  if (isStandalone) {
    document.body.classList.add('is-standalone');
  }

  // State
  let settings = { theme: 'auto', hideCodes: false, autoCopyOnFill: true };
  let vaultState = { encrypted: false, locked: false, autoLockMinutes: 30, accounts: [] };
  let activeTabInfo = { id: null, windowId: null, hostname: '', url: '' };
  let searchQuery = '';
  let pendingDeleteId = null;
  let currentQrUri = '';
  let pendingEncryptedBackupPayload = null;

  // Webcam & Phone Export State
  let cameraStream = null;
  let cameraScanTimer = null;
  let cameraSeenPayloads = new Set();
  let phoneExportUris = [];
  let phoneExportTitles = [];
  let phoneExportBatchIdx = 0;
  let phoneExportSelectedIds = new Set();

  // Map<accountId, { account, cardEl, digitsEl, copiedPillEl, timerProgressEl, timerSecondsEl, lastCounter, currentCode, revealedTemp }>
  const cardRegistry = new Map();
  let tickerInterval = null;
  let toastTimer = null;

  const RING_RADIUS = 11.5;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  // Elements
  const el = (id) => document.getElementById(id);

  // --- SVG Icon Helper (safe static templates only) ---
  function createSvgIcon(pathsHtml, viewBox = '0 0 24 24') {
    const tpl = document.createElement('template');
    tpl.innerHTML = `<svg viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${pathsHtml}</svg>`;
    return tpl.content.firstChild;
  }

  const ICONS = {
    pin: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3z"/><path d="M19 19h2v2h-2z"/><path d="M19 14h2v2h-2z"/><path d="M14 19h2v2h-2z"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    fill: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>'
  };

  // --- Toast ---
  function showToast(message, isError = false) {
    const toast = el('appToast');
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.toggle('is-error', Boolean(isError));
    toast.classList.remove('hidden');
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 3200);
  }

  // --- Theme ---
  function applyTheme(themePref) {
    let resolved = themePref;
    if (themePref === 'auto') {
      const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      resolved = prefersLight ? 'light' : 'dark';
    }
    document.documentElement.setAttribute('data-theme', resolved);
    const sel = el('selectTheme');
    if (sel && sel.value !== themePref) {
      sel.value = themePref;
    }
  }

  function updatePrivacyEyeUI() {
    const hide = Boolean(settings.hideCodes);
    el('iconEyeOpen').classList.toggle('hidden', hide);
    el('iconEyeOff').classList.toggle('hidden', !hide);
    el('btnToggleHide').classList.toggle('active-toggle', hide);
  }

  // --- Active Tab Discovery ---
  async function detectTargetTab() {
    if (typeof chrome === 'undefined' || !chrome.tabs) return;
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active && active.url && /^https?:\/\//i.test(active.url)) {
        const u = new URL(active.url);
        activeTabInfo = {
          id: active.id,
          windowId: active.windowId,
          hostname: u.hostname,
          url: active.url
        };
        return;
      }
      // If running in standalone extension tab, find last focused http(s) tab in window
      const allTabs = await chrome.tabs.query({ currentWindow: true });
      const webTabs = allTabs.filter((t) => t.url && /^https?:\/\//i.test(t.url));
      if (webTabs.length > 0) {
        const last = webTabs[webTabs.length - 1];
        const u = new URL(last.url);
        activeTabInfo = {
          id: last.id,
          windowId: last.windowId,
          hostname: u.hostname,
          url: last.url
        };
      }
    } catch (_) {
      // Ignore restricted chrome:// pages
    }
  }

  // --- Modal Helpers ---
  function openModal(id) {
    const m = el(id);
    if (m) m.classList.remove('hidden');
  }

  function closeModal(id) {
    const m = el(id);
    if (m) m.classList.add('hidden');
  }

  function switchAddTab(tabId) {
    document.querySelectorAll('#addTabsNav .tab-btn').forEach((btn) => {
      const active = btn.dataset.tab === tabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['tabQr', 'tabManual', 'tabMigrate'].forEach((id) => {
      el(id).classList.toggle('active', id === tabId);
    });
  }

  // --- Sorting & Filtering ---
  function getSortedFilteredAccounts() {
    const q = searchQuery.trim().toLowerCase();
    const host = activeTabInfo.hostname;

    const decorated = vaultState.accounts.map((acc, index) => {
      const domainMatched = host ? OTP.matchAccountToDomain(acc, host) : false;
      return { acc, index, domainMatched };
    });

    const filtered = q
      ? decorated.filter(({ acc }) => {
          const hay = `${acc.issuer} ${acc.accountName}`.toLowerCase();
          return hay.includes(q);
        })
      : decorated;

    filtered.sort((a, b) => {
      if (a.domainMatched !== b.domainMatched) return a.domainMatched ? -1 : 1;
      if (Boolean(a.acc.pinned) !== Boolean(b.acc.pinned)) return a.acc.pinned ? -1 : 1;
      return a.index - b.index;
    });

    return filtered;
  }

  function getInitials(issuer) {
    const clean = String(issuer || '?').trim();
    if (!clean) return '?';
    const words = clean.split(/[\s.\-_]+/).filter(Boolean);
    if (words.length >= 2) {
      return (words[0][0] + words[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function maskFormattedCode(formatted) {
    return String(formatted).replace(/[0-9]/g, '•');
  }

  // --- Render Account Cards ---
  async function renderView() {
    const isLocked = vaultState.encrypted && vaultState.locked;
    el('lockScreen').classList.toggle('hidden', !isLocked);
    el('mainView').classList.toggle('hidden', isLocked);
    el('btnQuickLock').classList.toggle('hidden', !vaultState.encrypted || isLocked);
    el('btnOpenAdd').classList.toggle('hidden', isLocked);
    el('btnScanCurrentTab').classList.toggle('hidden', isLocked);
    el('btnCropQr').classList.toggle('hidden', isLocked);

    if (isLocked) {
      el('accountCountLabel').textContent = 'Đã khóa bảo mật AES-256';
      setTimeout(() => el('unlockPasswordInput').focus(), 40);
      return;
    }

    const total = vaultState.accounts.length;
    el('accountCountLabel').textContent =
      total === 0
        ? 'Ngoại tuyến • Bảo mật'
        : `${total} tài khoản${vaultState.encrypted ? ' • Đã mã hóa' : ' • Ngoại tuyến'}`;

    const listEl = el('accountsList');
    const emptyEl = el('emptyState');
    const noResEl = el('noSearchResults');

    cardRegistry.clear();
    listEl.textContent = '';

    if (total === 0) {
      emptyEl.classList.remove('hidden');
      noResEl.classList.add('hidden');
      listEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    const items = getSortedFilteredAccounts();

    if (items.length === 0) {
      noResEl.classList.remove('hidden');
      el('noResultsQuery').textContent = `"${searchQuery.trim()}"`;
      listEl.classList.add('hidden');
      return;
    }

    noResEl.classList.add('hidden');
    listEl.classList.remove('hidden');

    const frag = document.createDocumentFragment();

    for (const { acc, domainMatched } of items) {
      const card = document.createElement('div');
      card.className = 'otp-card' + (domainMatched ? ' is-domain-match' : '');
      card.setAttribute('role', 'listitem');

      // Card Top
      const top = document.createElement('div');
      top.className = 'card-top';

      const identity = document.createElement('div');
      identity.className = 'card-identity';

      const avatar = document.createElement('div');
      avatar.className = 'issuer-avatar';
      avatar.style.backgroundColor = acc.color || OTP.pickColorForText(acc.issuer);
      avatar.textContent = getInitials(acc.issuer);

      const idText = document.createElement('div');
      idText.className = 'identity-text';

      const issuerRow = document.createElement('div');
      issuerRow.className = 'issuer-row';

      const issuerName = document.createElement('span');
      issuerName.className = 'issuer-name';
      issuerName.textContent = acc.issuer;
      issuerName.title = acc.issuer;
      issuerRow.appendChild(issuerName);

      if (domainMatched) {
        const badge = document.createElement('span');
        badge.className = 'match-badge';
        badge.textContent = 'Khớp trang này';
        issuerRow.appendChild(badge);
      }

      idText.appendChild(issuerRow);

      if (acc.accountName) {
        const accLabel = document.createElement('div');
        accLabel.className = 'account-label';
        accLabel.textContent = acc.accountName;
        accLabel.title = acc.accountName;
        idText.appendChild(accLabel);
      }

      identity.appendChild(avatar);
      identity.appendChild(idText);

      // Card Action Tools
      const tools = document.createElement('div');
      tools.className = 'card-tools';

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'tool-btn' + (acc.pinned ? ' is-pinned' : '');
      pinBtn.title = acc.pinned ? 'Bỏ ghim khỏi đầu danh sách' : 'Ghim lên đầu danh sách';
      pinBtn.setAttribute('aria-label', pinBtn.title);
      pinBtn.appendChild(createSvgIcon(ICONS.pin));
      pinBtn.addEventListener('click', () => togglePinAccount(acc.id));

      const qrBtn = document.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'tool-btn';
      qrBtn.title = 'Hiện mã QR tài khoản này';
      qrBtn.setAttribute('aria-label', qrBtn.title);
      qrBtn.appendChild(createSvgIcon(ICONS.qr));
      qrBtn.addEventListener('click', () => showAccountQrModal(acc));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'tool-btn';
      editBtn.title = 'Chỉnh sửa tên tài khoản';
      editBtn.setAttribute('aria-label', editBtn.title);
      editBtn.appendChild(createSvgIcon(ICONS.edit));
      editBtn.addEventListener('click', () => openEditModal(acc));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'tool-btn danger-hover';
      delBtn.title = 'Xóa tài khoản';
      delBtn.setAttribute('aria-label', delBtn.title);
      delBtn.appendChild(createSvgIcon(ICONS.trash));
      delBtn.addEventListener('click', () => openDeleteConfirm(acc));

      tools.append(pinBtn, qrBtn, editBtn, delBtn);
      top.append(identity, tools);

      // Card Bottom
      const bottom = document.createElement('div');
      bottom.className = 'card-bottom';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn';
      copyBtn.title = 'Nhấn để sao chép mã 2FA';
      copyBtn.setAttribute('aria-label', `Sao chép mã xác thực của ${acc.issuer}`);

      const digitsEl = document.createElement('span');
      digitsEl.className = 'otp-digits';
      digitsEl.textContent = '••• •••';

      const copiedPill = document.createElement('span');
      copiedPill.className = 'copied-pill hidden';
      copiedPill.textContent = 'Đã chép!';

      copyBtn.append(digitsEl, copiedPill);
      copyBtn.addEventListener('click', () => handleCopyCode(acc.id));

      const rightControls = document.createElement('div');
      rightControls.className = 'card-right-controls';

      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'autofill-btn';
      fillBtn.title = 'Tự động điền mã vào ô nhập trên trang web hiện tại';
      fillBtn.appendChild(createSvgIcon(ICONS.fill));
      const fillSpan = document.createElement('span');
      fillSpan.textContent = 'Điền';
      fillBtn.appendChild(fillSpan);
      fillBtn.addEventListener('click', () => handleAutoFillCode(acc.id));
      rightControls.appendChild(fillBtn);

      let timerProgressEl = null;
      let timerSecondsEl = null;

      if (acc.type === 'hotp') {
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'autofill-btn';
        nextBtn.title = `Mã theo lượt đếm (#${acc.counter}) — Nhấn để tăng lượt +1`;
        nextBtn.appendChild(createSvgIcon(ICONS.refresh));
        const cSpan = document.createElement('span');
        cSpan.textContent = `#${acc.counter}`;
        nextBtn.appendChild(cSpan);
        nextBtn.addEventListener('click', () => incrementHotpCounter(acc.id));
        rightControls.appendChild(nextBtn);
      } else {
        const timerBadge = document.createElement('div');
        timerBadge.className = 'timer-badge';
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('class', 'timer-svg');
        svg.setAttribute('viewBox', '0 0 30 30');

        const track = document.createElementNS(svgNS, 'circle');
        track.setAttribute('class', 'timer-track');
        track.setAttribute('cx', '15');
        track.setAttribute('cy', '15');
        track.setAttribute('r', String(RING_RADIUS));

        const prog = document.createElementNS(svgNS, 'circle');
        prog.setAttribute('class', 'timer-progress');
        prog.setAttribute('cx', '15');
        prog.setAttribute('cy', '15');
        prog.setAttribute('r', String(RING_RADIUS));
        prog.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
        prog.style.strokeDashoffset = '0';

        svg.append(track, prog);

        const secText = document.createElement('span');
        secText.className = 'timer-seconds';
        secText.textContent = '30';

        timerBadge.append(svg, secText);
        rightControls.appendChild(timerBadge);

        timerProgressEl = prog;
        timerSecondsEl = secText;
      }

      bottom.append(copyBtn, rightControls);
      card.append(top, bottom);
      frag.appendChild(card);

      cardRegistry.set(acc.id, {
        account: acc,
        cardEl: card,
        digitsEl,
        copiedPillEl: copiedPill,
        timerProgressEl,
        timerSecondsEl,
        lastCounter: null,
        currentCode: '',
        formattedCode: '',
        revealedTemp: false
      });
    }

    listEl.appendChild(frag);
    await tickLiveCodes(true);
  }

  // --- Live OTP Ticker (Zero DOM Thrashing) ---
  async function tickLiveCodes(forceRecalc = false) {
    if (vaultState.locked || cardRegistry.size === 0) return;
    const now = Date.now();
    const epochSec = Math.floor(now / 1000);

    for (const entry of cardRegistry.values()) {
      const acc = entry.account;
      if (acc.type === 'hotp') {
        if (forceRecalc || entry.lastCounter !== acc.counter) {
          try {
            const code = await OTP.generateHOTP(acc.secret, acc.counter, {
              digits: acc.digits,
              algorithm: acc.algorithm
            });
            entry.currentCode = code;
            entry.formattedCode = OTP.formatOtpCode(code);
            entry.lastCounter = acc.counter;
          } catch (_) {
            entry.currentCode = '';
            entry.formattedCode = 'LỖI MÃ';
          }
        }
        entry.digitsEl.textContent =
          settings.hideCodes && !entry.revealedTemp
            ? maskFormattedCode(entry.formattedCode)
            : entry.formattedCode;
        continue;
      }

      const period = acc.period || 30;
      const counter = Math.floor(epochSec / period);
      const remaining = period - (epochSec % period);

      if (forceRecalc || entry.lastCounter !== counter) {
        try {
          const res = await OTP.generateTOTP(acc.secret, {
            digits: acc.digits,
            period,
            algorithm: acc.algorithm,
            timestamp: now
          });
          entry.currentCode = res.code;
          entry.formattedCode = res.formattedCode;
          entry.lastCounter = counter;
        } catch (_) {
          entry.currentCode = '';
          entry.formattedCode = 'LỖI MÃ';
        }
      }

      entry.digitsEl.textContent =
        settings.hideCodes && !entry.revealedTemp
          ? maskFormattedCode(entry.formattedCode)
          : entry.formattedCode;

      if (entry.timerSecondsEl && entry.timerProgressEl) {
        entry.timerSecondsEl.textContent = String(remaining);
        const fraction = Math.max(0, Math.min(1, remaining / period));
        const offset = RING_CIRCUMFERENCE * (1 - fraction);
        entry.timerProgressEl.style.strokeDashoffset = `${offset}`;
      }

      const isCritical = remaining <= 3;
      const isExpiring = !isCritical && remaining <= 7;
      entry.cardEl.classList.toggle('is-critical', isCritical);
      entry.cardEl.classList.toggle('is-expiring', isExpiring);
    }
  }

  // --- Copy & Auto-fill ---
  async function handleCopyCode(accountId) {
    const entry = cardRegistry.get(accountId);
    if (!entry || !entry.currentCode) return;

    try {
      await navigator.clipboard.writeText(entry.currentCode);
      if (settings.hideCodes) {
        entry.revealedTemp = true;
        entry.digitsEl.textContent = entry.formattedCode;
      }
      entry.copiedPillEl.classList.remove('hidden');
      setTimeout(() => {
        entry.copiedPillEl.classList.add('hidden');
        if (settings.hideCodes) {
          entry.revealedTemp = false;
          entry.digitsEl.textContent = maskFormattedCode(entry.formattedCode);
        }
      }, 1800);
    } catch (_) {
      showToast('Không thể sao chép vào bộ nhớ tạm.', true);
    }
  }

  async function handleAutoFillCode(accountId) {
    const entry = cardRegistry.get(accountId);
    if (!entry || !entry.currentCode) return;

    const code = entry.currentCode;
    // Always copy to clipboard as reliable fallback
    try {
      await navigator.clipboard.writeText(code);
    } catch (_) {}

    if (!activeTabInfo.id || typeof chrome === 'undefined' || !chrome.scripting) {
      showToast(`Đã sao chép ${entry.formattedCode}! Hãy nhấn Ctrl+V vào ô nhập mã.`);
      return;
    }

    try {
      const injectionResults = await chrome.scripting.executeScript({
        target: { tabId: activeTabInfo.id, allFrames: true },
        func: injectedPageOtpFiller,
        args: [code]
      });

      const filledAny =
        Array.isArray(injectionResults) &&
        injectionResults.some((r) => r && r.result && r.result.filled === true);

      if (filledAny) {
        showToast(`Đã tự động điền mã ${entry.formattedCode} vào trang web!`);
      } else {
        showToast(`Đã chép ${entry.formattedCode}! Không tìm thấy ô 2FA tự động — hãy nhấn Ctrl+V.`);
      }
    } catch (_) {
      showToast(`Đã sao chép ${entry.formattedCode}! Hãy nhấn Ctrl+V vào ô xác thực trên web.`);
    }
  }

  /**
   * Runs inside the target webpage to fill either single OTP input or 6/8-box split OTP inputs
   * Compatible with React, Vue, Next.js, Angular controlled components.
   */
  function injectedPageOtpFiller(otpCode) {
    function isVisible(elem) {
      if (!elem || elem.disabled || elem.readOnly) return false;
      const rect = elem.getBoundingClientRect();
      const style = window.getComputedStyle(elem);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }

    function setNativeInputValue(input, val) {
      input.focus();
      const proto = window.HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') {
        desc.set.call(input, val);
      } else {
        input.value = val;
      }
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertFromPaste' }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    }

    const digits = String(otpCode);

    // 1. Check split single-character OTP boxes (e.g. 6 sibling <input maxlength="1">)
    const allInputs = Array.from(document.querySelectorAll('input')).filter(isVisible);
    const singleCharInputs = allInputs.filter(
      (inp) =>
        Number(inp.maxLength) === 1 &&
        ['text', 'tel', 'number', 'password', ''].includes((inp.type || 'text').toLowerCase())
    );
    if (singleCharInputs.length >= digits.length) {
      const slice = singleCharInputs.slice(0, digits.length);
      for (let i = 0; i < digits.length; i++) {
        setNativeInputValue(slice[i], digits[i]);
      }
      return { filled: true, mode: 'split' };
    }

    // 2. Currently focused input if suitable
    const active = document.activeElement;
    if (
      active &&
      active.tagName === 'INPUT' &&
      isVisible(active) &&
      !['checkbox', 'radio', 'submit', 'button', 'file', 'hidden', 'email', 'search'].includes(
        (active.type || '').toLowerCase()
      )
    ) {
      const hint = `${active.name} ${active.id} ${active.placeholder} ${active.autocomplete}`.toLowerCase();
      if ((active.type || '').toLowerCase() !== 'password' || /otp|totp|2fa|code|pin|token|mfa|verify/.test(hint)) {
        setNativeInputValue(active, digits);
        return { filled: true, mode: 'active' };
      }
    }

    // 3. Explicit autocomplete="one-time-code"
    const otc = allInputs.find((i) => (i.autocomplete || '').toLowerCase().includes('one-time-code'));
    if (otc) {
      setNativeInputValue(otc, digits);
      return { filled: true, mode: 'one-time-code' };
    }

    // 4. Heuristic match on name / id / placeholder / aria-label
    const otpRegex = /otp|totp|2fa|two[-_]?factor|mfa|auth[-_]?code|verify[-_]?code|verification|security[-_]?code|token|mã xác thực|mã otp/i;
    const matched = allInputs.find((inp) => {
      const t = (inp.type || 'text').toLowerCase();
      if (!['text', 'tel', 'number', 'password'].includes(t)) return false;
      const meta = [
        inp.name,
        inp.id,
        inp.placeholder,
        inp.getAttribute('aria-label'),
        inp.className
      ]
        .filter(Boolean)
        .join(' ');
      return otpRegex.test(meta) || Number(inp.maxLength) === digits.length;
    });

    if (matched) {
      setNativeInputValue(matched, digits);
      return { filled: true, mode: 'heuristic' };
    }

    return { filled: false };
  }

  // --- Account CRUD Operations ---
  async function togglePinAccount(accountId) {
    const updated = vaultState.accounts.map((a) =>
      a.id === accountId ? Object.assign({}, a, { pinned: !a.pinned }) : a
    );
    await Vault.saveAccounts(updated);
    vaultState.accounts = updated;
    await renderView();
  }

  async function incrementHotpCounter(accountId) {
    const updated = vaultState.accounts.map((a) =>
      a.id === accountId ? Object.assign({}, a, { counter: (Number(a.counter) || 0) + 1 }) : a
    );
    await Vault.saveAccounts(updated);
    vaultState.accounts = updated;
    await renderView();
    showToast('Đã chuyển sang mã HOTP kế tiếp!');
  }

  function showAccountQrModal(acc) {
    currentQrUri = OTP.buildOtpAuthUri(acc);
    el('qrViewSubtitle').textContent = acc.accountName
      ? `${acc.issuer} (${acc.accountName})`
      : acc.issuer;
    const container = el('qrSvgContainer');
    try {
      // Safe SVG generated exclusively from qrcode-generator createSvgTag
      container.innerHTML = QR.renderQrSvg(currentQrUri, 5, 14);
      openModal('qrViewModal');
    } catch (err) {
      showToast(err.message || 'Không thể tạo mã QR.', true);
    }
  }

  function openAddModal(defaultTab = 'tabQr') {
    el('addModalTitle').textContent = 'Thêm mã xác thực 2FA';
    el('addTabsNav').classList.remove('hidden');
    el('editAccountId').value = '';
    el('manualForm').reset();
    el('secretFieldGroup').classList.remove('hidden');
    el('inputSecret').required = true;
    el('inputSecret').type = 'password';
    el('periodFieldWrap').classList.remove('hidden');
    el('counterFieldWrap').classList.add('hidden');
    el('manualFormError').classList.add('hidden');
    el('uriImportError').classList.add('hidden');
    switchAddTab(defaultTab);
    openModal('addModal');
  }

  function openEditModal(acc) {
    el('addModalTitle').textContent = 'Chỉnh sửa tài khoản';
    el('addTabsNav').classList.add('hidden');
    switchAddTab('tabManual');

    el('editAccountId').value = acc.id;
    el('inputIssuer').value = acc.issuer;
    el('inputAccountName').value = acc.accountName || '';
    el('inputSecret').value = acc.secret;
    el('inputSecret').type = 'password';
    el('inputOtpType').value = acc.type || 'totp';
    el('inputDigits').value = String(acc.digits || 6);
    el('inputPeriod').value = String(acc.period || 30);
    el('inputCounter').value = String(acc.counter || 0);
    el('inputAlgorithm').value = acc.algorithm || 'SHA-1';

    const isHotp = acc.type === 'hotp';
    el('periodFieldWrap').classList.toggle('hidden', isHotp);
    el('counterFieldWrap').classList.toggle('hidden', !isHotp);
    el('manualFormError').classList.add('hidden');

    openModal('addModal');
    setTimeout(() => el('inputIssuer').focus(), 40);
  }

  function openDeleteConfirm(acc) {
    pendingDeleteId = acc.id;
    el('deleteAccountLabel').textContent = acc.accountName
      ? `${acc.issuer} (${acc.accountName})`
      : acc.issuer;
    openModal('deleteModal');
  }

  // --- QR Scanning Flows ---
  async function scanCurrentVisibleTab() {
    if (typeof chrome === 'undefined' || !chrome.tabs) {
      showToast('Chức năng quét tab chỉ hoạt động trong tiện ích Chrome.', true);
      return;
    }

    try {
      const targetWindowId = activeTabInfo.windowId || chrome.windows.WINDOW_ID_CURRENT;
      // If we are inside standalone extension tab, warn user if current active tab is extension itself
      const [currentActive] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (currentActive && currentActive.url && !/^https?:\/\//i.test(currentActive.url) && !/^file:\/\//i.test(currentActive.url)) {
        showToast('Hãy mở tab trang web đang hiển thị mã QR rồi bấm biểu tượng VaultOTP trên thanh công cụ.', true);
        return;
      }

      const dataUrl = await chrome.tabs.captureVisibleTab(targetWindowId, { format: 'png' });
      const decoded = await QR.decodeQrFromDataUrl(dataUrl);

      if (!decoded) {
        showToast('Không tự tìm thấy mã QR trên trang. Hãy thử nút "Khoanh vùng QR" bên cạnh!', true);
        return;
      }

      await importDecodedOtpString(decoded, 'quét trang web');
    } catch (err) {
      showToast(
        err && err.message
          ? err.message
          : 'Không thể chụp màn hình tab này (trang nội bộ Chrome không cho phép quét).',
        true
      );
    }
  }

  async function startInteractiveRegionCrop() {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) return;

    const [currentActive] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!currentActive || !currentActive.id || !currentActive.url || !/^https?:\/\//i.test(currentActive.url)) {
      showToast('Hãy mở trang web có chứa mã QR trước khi dùng công cụ khoanh vùng.', true);
      return;
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: currentActive.id },
        files: ['content/screen-cropper.js']
      });
      if (!isStandalone) {
        window.close();
      } else {
        showToast('Đã bật khung chọn trên trang web — hãy chuyển sang tab đó để kéo chuột!');
      }
    } catch (_) {
      showToast('Trang web này không cho phép chạy công cụ khoanh vùng. Hãy dùng Win+Shift+S rồi bấm Ctrl+V!', true);
    }
  }

  async function handleImageBlobQr(blob) {
    try {
      const qrText = await QR.decodeQrFromBlob(blob);
      if (!qrText) {
        showToast('Không tìm thấy mã QR hợp lệ trong bức ảnh này.', true);
        return;
      }
      await importDecodedOtpString(qrText, 'ảnh QR');
    } catch (err) {
      showToast(err.message || 'Lỗi khi đọc file ảnh QR.', true);
    }
  }

  async function importDecodedOtpString(rawString, sourceName = 'mã QR') {
    const parsed = OTP.parseOtpInput(rawString);
    const res = await Vault.mergeImportedAccounts(parsed);
    vaultState.accounts = res.accounts;
    closeModal('addModal');
    await renderView();

    if (res.added > 1) {
      showToast(`Tuyệt vời! Đã nhập ${res.added} tài khoản từ ${sourceName}.`);
    } else if (res.added === 1) {
      const item = res.addedItems[0];
      showToast(`Đã thêm ${item.issuer}${item.accountName ? ' (' + item.accountName + ')' : ''}!`);
      // Auto-copy first added account code immediately for instant verification!
      setTimeout(() => handleCopyCode(item.id), 80);
    } else {
      showToast('Tài khoản trong mã QR này đã có sẵn trong danh sách của bạn.');
    }
  }

  // --- Webcam QR Scanner (For scanning Google Authenticator directly from phone screen) ---
  async function launchWebcamScanner() {
    // First-time Chrome camera permission prompt cannot render inside toolbar popup;
    // seamlessly open standalone tab if camera permission is not yet 'granted'.
    if (!isStandalone && typeof chrome !== 'undefined' && chrome.tabs) {
      let alreadyGranted = false;
      try {
        if (navigator.permissions && navigator.permissions.query) {
          const perm = await navigator.permissions.query({ name: 'camera' });
          alreadyGranted = perm && perm.state === 'granted';
        }
      } catch (_) {}

      if (!alreadyGranted) {
        chrome.tabs.create({
          url: chrome.runtime.getURL('popup/popup.html?standalone=1&open=camera')
        });
        return;
      }
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Thiết bị này không hỗ trợ mở Camera/Webcam.', true);
      return;
    }

    stopWebcamScanner();
    cameraSeenPayloads = new Set();
    closeModal('addModal');
    openModal('cameraModal');

    const statusEl = el('cameraStatusText');
    statusEl.classList.remove('is-success');
    statusEl.textContent = 'Đang kết nối Webcam... Hãy cho phép quyền Camera nếu Chrome hỏi.';

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });

      const video = el('cameraVideo');
      video.srcObject = cameraStream;
      await video.play();

      statusEl.textContent = 'Đưa mã QR trên màn hình điện thoại vào khung ngắm...';

      const scanCanvas = document.createElement('canvas');
      const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

      cameraScanTimer = setInterval(async () => {
        if (!video.videoWidth || !video.videoHeight) return;
        scanCanvas.width = video.videoWidth;
        scanCanvas.height = video.videoHeight;
        scanCtx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);

        const imgData = scanCtx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
        const found = window.jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'attemptBoth'
        });

        if (found && found.data) {
          const raw = found.data.trim();
          if (cameraSeenPayloads.has(raw)) return;
          cameraSeenPayloads.add(raw);

          try {
            const parsed = OTP.parseOtpInput(raw);
            const res = await Vault.mergeImportedAccounts(parsed);
            vaultState.accounts = res.accounts;
            await renderView();

            statusEl.classList.add('is-success');
            if (/^otpauth-migration:\/\//i.test(raw)) {
              // Keep camera open in case Google Authenticator phone screen has QR 2/2 next!
              statusEl.textContent = `Đã nhận ${res.added} tài khoản mới! Nếu điện thoại còn mã QR tiếp theo (2/2), hãy bấm Tiếp trên điện thoại rồi giơ lên tiếp, hoặc nhấn Đóng Camera.`;
              showToast(`Đã nhập ${res.added} tài khoản từ Google Authenticator!`);
            } else {
              stopWebcamScanner();
              closeModal('cameraModal');
              showToast(
                res.added > 0
                  ? `Đã quét thành công mã 2FA của ${parsed[0].issuer}!`
                  : `Tài khoản ${parsed[0].issuer} đã có sẵn trong danh sách.`
              );
            }
          } catch (err) {
            statusEl.classList.remove('is-success');
            statusEl.textContent = err.message || 'Mã QR vừa quét không phải mã xác thực 2FA.';
          }
        }
      }, 220);
    } catch (_) {
      statusEl.textContent = 'Không mở được Webcam (hãy kiểm tra quyền Camera trên thanh địa chỉ Chrome).';
    }
  }

  function stopWebcamScanner() {
    if (cameraScanTimer) {
      clearInterval(cameraScanTimer);
      cameraScanTimer = null;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    const video = el('cameraVideo');
    if (video) video.srcObject = null;
  }

  // --- Export Accounts QR to Phone Google Authenticator ---
  function openPhoneExportModal() {
    if (vaultState.accounts.length === 0) {
      showToast('Chưa có tài khoản nào trong danh sách để chuyển sang điện thoại.', true);
      return;
    }
    closeModal('addModal');
    closeModal('settingsModal');

    phoneExportSelectedIds = new Set(vaultState.accounts.map((a) => a.id));
    renderPhoneExportChecklist();
    rebuildPhoneExportQrs();
    openModal('phoneExportModal');
  }

  function renderPhoneExportChecklist() {
    const box = el('exportChecklist');
    box.textContent = '';
    const frag = document.createDocumentFragment();

    for (const acc of vaultState.accounts) {
      const label = document.createElement('label');
      label.className = 'export-check-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = phoneExportSelectedIds.has(acc.id);
      cb.addEventListener('change', () => {
        if (cb.checked) phoneExportSelectedIds.add(acc.id);
        else phoneExportSelectedIds.delete(acc.id);
        rebuildPhoneExportQrs();
      });

      const span = document.createElement('span');
      span.className = 'export-check-label';
      span.textContent = acc.accountName ? `${acc.issuer} (${acc.accountName})` : acc.issuer;

      label.append(cb, span);
      frag.appendChild(label);
    }
    box.appendChild(frag);
  }

  function rebuildPhoneExportQrs() {
    const selected = vaultState.accounts.filter((a) => phoneExportSelectedIds.has(a.id));
    const qrBox = el('phoneExportQrBox');
    const pager = el('phoneExportPager');
    const appMode = el('exportPhoneAppType') ? el('exportPhoneAppType').value : 'standard';

    if (selected.length === 0) {
      phoneExportUris = [];
      phoneExportTitles = [];
      qrBox.textContent = 'Hãy tích chọn ít nhất 1 tài khoản';
      qrBox.style.color = '#64748B';
      qrBox.style.fontSize = '12.5px';
      pager.classList.add('hidden');
      return;
    }

    if (appMode === 'standard' || selected.length === 1) {
      // Compatible 100% with Microsoft Authenticator, Apple Passwords, Authy, 2FAS, Google Authenticator
      phoneExportUris = selected.map((acc) => OTP.buildOtpAuthUri(acc));
      phoneExportTitles = selected.map((acc) => acc.issuer);
    } else {
      phoneExportUris = OTP.buildGoogleMigrationUris(selected, 8);
      phoneExportTitles = phoneExportUris.map((_, idx) => `Gói ${idx + 1}`);
    }
    phoneExportBatchIdx = 0;
    renderCurrentPhoneExportBatch();
  }

  function renderCurrentPhoneExportBatch() {
    const qrBox = el('phoneExportQrBox');
    const pager = el('phoneExportPager');
    if (phoneExportUris.length === 0) return;

    const uri = phoneExportUris[phoneExportBatchIdx];
    qrBox.innerHTML = QR.renderQrSvg(uri, 4, 12);

    if (phoneExportUris.length > 1) {
      pager.classList.remove('hidden');
      const title = phoneExportTitles[phoneExportBatchIdx] || '';
      el('phoneExportBatchLabel').textContent = `${phoneExportBatchIdx + 1}/${phoneExportUris.length}${title ? ' • ' + title : ''}`;
      el('btnExportPrevQr').disabled = phoneExportBatchIdx === 0;
      el('btnExportNextQr').disabled = phoneExportBatchIdx === phoneExportUris.length - 1;
    } else {
      pager.classList.add('hidden');
    }
  }

  // --- Backup Download Helper ---
  function triggerFileDownload(filename, textContent, mimeType = 'application/json') {
    const blob = new Blob([textContent], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function updateSecuritySettingsUI() {
    const pill = el('encryptionStatusPill');
    const saveBtn = el('btnSaveMasterPass');
    const disableBtn = el('btnDisableMasterPass');
    const label = el('masterPassLabel');
    const autoLockSel = el('selectAutoLock');

    autoLockSel.value = String(vaultState.autoLockMinutes ?? 30);

    if (vaultState.encrypted) {
      pill.textContent = 'Đang bật AES-256';
      pill.classList.add('is-active');
      label.textContent = 'Nhập mật khẩu mới (hoặc mật khẩu hiện tại nếu muốn tắt khóa)';
      saveBtn.textContent = 'Đổi mật khẩu khóa';
      disableBtn.classList.remove('hidden');
    } else {
      pill.textContent = 'Chưa bật';
      pill.classList.remove('is-active');
      label.textContent = 'Đặt mật khẩu chính bảo vệ kho mã';
      saveBtn.textContent = 'Bật mã hóa mật khẩu';
      disableBtn.classList.add('hidden');
    }
  }

  // --- Event Bindings ---
  function bindEvents() {
    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          if (backdrop.id === 'cameraModal') stopWebcamScanner();
          backdrop.classList.add('hidden');
        }
      });
    });

    // Global Escape & Ctrl+F & Ctrl+V Paste
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        stopWebcamScanner();
        ['cameraModal', 'phoneExportModal', 'qrViewModal', 'deleteModal', 'addModal', 'settingsModal'].forEach(closeModal);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (!vaultState.locked) {
          e.preventDefault();
          el('searchInput').focus();
          el('searchInput').select();
        }
      }
    });

    // Global Paste (Ctrl+V) for QR Screenshots OR otpauth:// / otpauth-migration:// strings anywhere!
    window.addEventListener('paste', async (e) => {
      if (vaultState.locked) return;
      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      const isTypingInField =
        (activeTag === 'INPUT' || activeTag === 'TEXTAREA') &&
        document.activeElement.id !== 'searchInput';

      const items = e.clipboardData ? Array.from(e.clipboardData.items || []) : [];
      const imageItem = items.find((it) => it.type && it.type.startsWith('image/'));
      if (imageItem) {
        e.preventDefault();
        const blob = imageItem.getAsFile();
        if (blob) await handleImageBlobQr(blob);
        return;
      }

      if (!isTypingInField && e.clipboardData) {
        const text = (e.clipboardData.getData('text/plain') || '').trim();
        if (/^(otpauth:\/\/|otpauth-migration:\/\/)/i.test(text)) {
          e.preventDefault();
          try {
            await importDecodedOtpString(text, 'bộ nhớ tạm');
          } catch (err) {
            showToast(err.message || 'Đường dẫn OTP vừa dán không hợp lệ.', true);
          }
        }
      }
    });

    // Topbar actions
    el('btnScanCurrentTab').addEventListener('click', scanCurrentVisibleTab);
    el('btnCropQr').addEventListener('click', startInteractiveRegionCrop);
    el('btnOpenAdd').addEventListener('click', () => openAddModal('tabQr'));

    el('btnToggleHide').addEventListener('click', async () => {
      settings = await Vault.saveSettings({ hideCodes: !settings.hideCodes });
      updatePrivacyEyeUI();
      await tickLiveCodes(false);
    });

    el('btnQuickLock').addEventListener('click', async () => {
      await Vault.lockVault();
      vaultState = await Vault.getVaultState();
      await renderView();
      showToast('Đã khóa kho mã bảo mật.');
    });

    el('btnOpenSettings').addEventListener('click', () => {
      el('masterPassError').classList.add('hidden');
      el('backupError').classList.add('hidden');
      el('decryptImportBox').classList.add('hidden');
      el('masterPassInput').value = '';
      updateSecuritySettingsUI();
      openModal('settingsModal');
    });

    // Empty state buttons
    el('btnEmptyScanTab').addEventListener('click', scanCurrentVisibleTab);
    el('btnEmptyManual').addEventListener('click', () => openAddModal('tabMigrate'));

    // Search
    el('searchInput').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      el('btnClearSearch').classList.toggle('hidden', !searchQuery);
      renderView();
    });

    el('btnClearSearch').addEventListener('click', () => {
      searchQuery = '';
      el('searchInput').value = '';
      el('btnClearSearch').classList.add('hidden');
      renderView();
      el('searchInput').focus();
    });

    // Unlock Form
    el('unlockForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = el('unlockError');
      errEl.classList.add('hidden');
      const pass = el('unlockPasswordInput').value;
      try {
        vaultState = await Vault.unlockVault(pass);
        el('unlockPasswordInput').value = '';
        await renderView();
      } catch (err) {
        errEl.textContent = err.message || 'Mật khẩu không chính xác.';
        errEl.classList.remove('hidden');
        el('unlockPasswordInput').select();
      }
    });

    // Add Modal Tabs
    document.querySelectorAll('#addTabsNav .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchAddTab(btn.dataset.tab));
    });

    el('btnModalScanTab').addEventListener('click', scanCurrentVisibleTab);
    el('btnModalCropTab').addEventListener('click', startInteractiveRegionCrop);
    el('btnOpenWebcamQr').addEventListener('click', (e) => {
      e.stopPropagation();
      launchWebcamScanner();
    });
    el('btnMigrateWebcam').addEventListener('click', launchWebcamScanner);
    el('btnOpenPhoneExport').addEventListener('click', openPhoneExportModal);
    el('btnSettingsPhoneExport').addEventListener('click', openPhoneExportModal);

    // Camera Modal Controls
    el('btnCloseCameraModal').addEventListener('click', () => {
      stopWebcamScanner();
      closeModal('cameraModal');
    });
    el('btnFinishCamera').addEventListener('click', () => {
      stopWebcamScanner();
      closeModal('cameraModal');
    });
    el('btnToggleCameraMirror').addEventListener('click', () => {
      el('cameraVideo').classList.toggle('is-mirrored');
    });

    // Phone Export Modal Controls
    el('exportPhoneAppType').addEventListener('change', rebuildPhoneExportQrs);
    el('btnExportSelectAll').addEventListener('click', () => {
      phoneExportSelectedIds = new Set(vaultState.accounts.map((a) => a.id));
      renderPhoneExportChecklist();
      rebuildPhoneExportQrs();
    });
    el('btnExportSelectNone').addEventListener('click', () => {
      phoneExportSelectedIds.clear();
      renderPhoneExportChecklist();
      rebuildPhoneExportQrs();
    });
    el('btnExportPrevQr').addEventListener('click', () => {
      if (phoneExportBatchIdx > 0) {
        phoneExportBatchIdx--;
        renderCurrentPhoneExportBatch();
      }
    });
    el('btnExportNextQr').addEventListener('click', () => {
      if (phoneExportBatchIdx < phoneExportUris.length - 1) {
        phoneExportBatchIdx++;
        renderCurrentPhoneExportBatch();
      }
    });

    // Dropzone & File Picker (Windows popup focus-loss protection!)
    const dropzone = el('qrDropzone');
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await handleImageBlobQr(file);
    });

    el('btnPickQrFile').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isStandalone && typeof chrome !== 'undefined' && chrome.tabs) {
        // Opening native file dialog inside Chrome toolbar popup closes the popup on Windows;
        // open standalone tab seamlessly so file selection always succeeds!
        chrome.tabs.create({
          url: chrome.runtime.getURL('popup/popup.html?standalone=1&open=qr')
        });
        return;
      }
      el('qrFileInput').click();
    });

    el('qrFileInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await handleImageBlobQr(file);
      e.target.value = '';
    });

    // Manual Form
    el('btnToggleSecretVis').addEventListener('click', () => {
      const inp = el('inputSecret');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    el('inputOtpType').addEventListener('change', (e) => {
      const isHotp = e.target.value === 'hotp';
      el('periodFieldWrap').classList.toggle('hidden', isHotp);
      el('counterFieldWrap').classList.toggle('hidden', !isHotp);
    });

    el('manualForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = el('manualFormError');
      errEl.classList.add('hidden');

      try {
        const editId = el('editAccountId').value;
        const normalized = OTP.normalizeAccount({
          id: editId || undefined,
          issuer: el('inputIssuer').value,
          accountName: el('inputAccountName').value,
          secret: el('inputSecret').value,
          type: el('inputOtpType').value,
          digits: Number(el('inputDigits').value),
          period: Number(el('inputPeriod').value),
          counter: Number(el('inputCounter').value),
          algorithm: el('inputAlgorithm').value
        });

        let updatedList;
        if (editId) {
          updatedList = vaultState.accounts.map((a) =>
            a.id === editId
              ? Object.assign({}, a, normalized, { pinned: a.pinned, createdAt: a.createdAt })
              : a
          );
          await Vault.saveAccounts(updatedList);
          vaultState.accounts = updatedList;
          closeModal('addModal');
          await renderView();
          showToast('Đã cập nhật thông tin tài khoản!');
        } else {
          const res = await Vault.mergeImportedAccounts([normalized]);
          vaultState.accounts = res.accounts;
          closeModal('addModal');
          await renderView();
          if (res.added > 0) {
            showToast(`Đã thêm mã 2FA cho ${normalized.issuer}!`);
          } else {
            showToast('Tài khoản với mã khóa này đã tồn tại.');
          }
        }
      } catch (err) {
        errEl.textContent = err.message || 'Thông tin nhập chưa hợp lệ.';
        errEl.classList.remove('hidden');
      }
    });

    // URI Migration Form
    el('uriImportForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = el('uriImportError');
      errEl.classList.add('hidden');
      try {
        const raw = el('uriTextarea').value;
        await importDecodedOtpString(raw, 'danh sách đường dẫn');
        el('uriTextarea').value = '';
      } catch (err) {
        errEl.textContent = err.message || 'Không phân tích được dữ liệu.';
        errEl.classList.remove('hidden');
      }
    });

    // QR View Copy URI
    el('btnCopyOtpUri').addEventListener('click', async () => {
      if (!currentQrUri) return;
      try {
        await navigator.clipboard.writeText(currentQrUri);
        showToast('Đã sao chép đường dẫn otpauth:// vào bộ nhớ tạm!');
      } catch (_) {
        showToast('Không thể sao chép.', true);
      }
    });

    // Delete Confirm
    el('btnConfirmDelete').addEventListener('click', async () => {
      if (!pendingDeleteId) return;
      const updated = vaultState.accounts.filter((a) => a.id !== pendingDeleteId);
      pendingDeleteId = null;
      await Vault.saveAccounts(updated);
      vaultState.accounts = updated;
      closeModal('deleteModal');
      await renderView();
      showToast('Đã xóa tài khoản khỏi danh sách.');
    });

    // Settings: Theme & Full Tab
    el('selectTheme').addEventListener('change', async (e) => {
      settings = await Vault.saveSettings({ theme: e.target.value });
      applyTheme(settings.theme);
    });

    el('btnOpenFullTab').addEventListener('click', () => {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        chrome.tabs.create({
          url: chrome.runtime.getURL('popup/popup.html?standalone=1')
        });
      }
    });

    // Settings: Master Password
    el('masterPassForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = el('masterPassError');
      errEl.classList.add('hidden');
      const pass = el('masterPassInput').value;
      const autoLock = Number(el('selectAutoLock').value);
      try {
        await Vault.enableMasterPassword(pass, autoLock);
        vaultState = await Vault.getVaultState();
        el('masterPassInput').value = '';
        updateSecuritySettingsUI();
        await renderView();
        showToast('Đã bật bảo vệ mật khẩu chính AES-256!');
      } catch (err) {
        errEl.textContent = err.message || 'Không thể lưu mật khẩu.';
        errEl.classList.remove('hidden');
      }
    });

    el('btnDisableMasterPass').addEventListener('click', async () => {
      const errEl = el('masterPassError');
      errEl.classList.add('hidden');
      const currentPass = el('masterPassInput').value;
      if (!currentPass) {
        errEl.textContent = 'Vui lòng nhập mật khẩu hiện tại vào ô phía trên để xác nhận tắt khóa.';
        errEl.classList.remove('hidden');
        el('masterPassInput').focus();
        return;
      }
      try {
        await Vault.disableMasterPassword(currentPass);
        vaultState = await Vault.getVaultState();
        el('masterPassInput').value = '';
        updateSecuritySettingsUI();
        await renderView();
        showToast('Đã tắt khóa mật khẩu chính.');
      } catch (err) {
        errEl.textContent = err.message || 'Mật khẩu hiện tại không đúng.';
        errEl.classList.remove('hidden');
      }
    });

    // Settings: Backup & Restore
    el('btnExportEncrypted').addEventListener('click', async () => {
      const errEl = el('backupError');
      errEl.classList.add('hidden');
      if (vaultState.accounts.length === 0) {
        errEl.textContent = 'Chưa có tài khoản nào để sao lưu.';
        errEl.classList.remove('hidden');
        return;
      }
      const pass = el('backupPassInput').value;
      try {
        const encryptedObj = await Vault.encryptBackupWithPassword(vaultState.accounts, pass);
        const dateStr = new Date().toISOString().slice(0, 10);
        triggerFileDownload(
          `vaultotp-backup-${dateStr}.vaultotp.json`,
          JSON.stringify(encryptedObj, null, 2),
          'application/json'
        );
        el('backupPassInput').value = '';
        showToast('Đã tải xuống file sao lưu mã hóa AES-256!');
      } catch (err) {
        errEl.textContent = err.message || 'Lỗi tạo bản sao lưu.';
        errEl.classList.remove('hidden');
      }
    });

    el('btnExportPlainTxt').addEventListener('click', () => {
      const errEl = el('backupError');
      errEl.classList.add('hidden');
      if (vaultState.accounts.length === 0) {
        errEl.textContent = 'Chưa có tài khoản nào để xuất.';
        errEl.classList.remove('hidden');
        return;
      }
      const lines = vaultState.accounts.map((a) => OTP.buildOtpAuthUri(a)).join('\n');
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerFileDownload(`vaultotp-uris-${dateStr}.txt`, lines, 'text/plain;charset=utf-8');
      showToast('Đã xuất danh sách URI! Hãy cất giữ file này cẩn thận.');
    });

    el('btnImportBackupFile').addEventListener('click', () => {
      if (!isStandalone && typeof chrome !== 'undefined' && chrome.tabs) {
        chrome.tabs.create({
          url: chrome.runtime.getURL('popup/popup.html?standalone=1&open=backup')
        });
        return;
      }
      el('backupFileInput').click();
    });

    el('backupFileInput').addEventListener('change', async (e) => {
      const errEl = el('backupError');
      errEl.classList.add('hidden');
      el('decryptImportBox').classList.add('hidden');
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;

      try {
        const text = await file.text();
        const accounts = OTP.parseOtpInput(text);
        const res = await Vault.mergeImportedAccounts(accounts);
        vaultState.accounts = res.accounts;
        await renderView();
        showToast(`Đã khôi phục thành công ${res.added} tài khoản mới (${res.skipped} trùng lặp)!`);
      } catch (err) {
        if (err && err.code === 'ENCRYPTED_BACKUP' && err.payload) {
          pendingEncryptedBackupPayload = err.payload;
          el('decryptImportBox').classList.remove('hidden');
          el('importDecryptPass').value = '';
          el('importDecryptPass').focus();
        } else {
          errEl.textContent = err.message || 'File sao lưu không hợp lệ.';
          errEl.classList.remove('hidden');
        }
      }
    });

    el('btnConfirmDecryptImport').addEventListener('click', async () => {
      if (!pendingEncryptedBackupPayload) return;
      const errEl = el('backupError');
      errEl.classList.add('hidden');
      try {
        const pass = el('importDecryptPass').value;
        const decryptedAccounts = await Vault.decryptBackupWithPassword(
          pendingEncryptedBackupPayload,
          pass
        );
        const res = await Vault.mergeImportedAccounts(decryptedAccounts);
        pendingEncryptedBackupPayload = null;
        el('decryptImportBox').classList.add('hidden');
        el('importDecryptPass').value = '';
        vaultState.accounts = res.accounts;
        await renderView();
        showToast(`Giải mã thành công! Đã khôi phục ${res.added} tài khoản mới.`);
      } catch (err) {
        errEl.textContent = err.message || 'Mật khẩu giải mã không chính xác.';
        errEl.classList.remove('hidden');
      }
    });

    // Live sync across tabs if background worker adds a cropped QR account
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(async (changes, areaName) => {
        if (areaName === 'local' && (changes.vault_meta_v1 || changes.vault_plain_accounts_v1)) {
          vaultState = await Vault.getVaultState();
          await renderView();
        }
      });
    }
  }

  // --- Bootstrap ---
  async function init() {
    settings = await Vault.getSettings();
    applyTheme(settings.theme);
    updatePrivacyEyeUI();

    await detectTargetTab();
    vaultState = await Vault.getVaultState();

    bindEvents();
    await renderView();

    tickerInterval = setInterval(() => {
      tickLiveCodes(false);
    }, 500);

    // Handle deep-linked standalone action (?standalone=1&open=qr | backup | camera)
    const openAction = urlParams.get('open');
    if (openAction === 'qr' && !vaultState.locked) {
      openAddModal('tabQr');
    } else if (openAction === 'backup' && !vaultState.locked) {
      updateSecuritySettingsUI();
      openModal('settingsModal');
    } else if (openAction === 'camera' && !vaultState.locked) {
      launchWebcamScanner();
    }
  }

  window.addEventListener('unload', () => {
    stopWebcamScanner();
    if (tickerInterval) clearInterval(tickerInterval);
  });

  init();
})();
