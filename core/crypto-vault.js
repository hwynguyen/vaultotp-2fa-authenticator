/**
 * VaultCrypto — AES-256-GCM + PBKDF2 (210,000 iterations, SHA-256) Vault & Encrypted Backup
 * Uses Chrome MV3 chrome.storage.local (at-rest) and chrome.storage.session (RAM-only unlock session).
 */
(function (root) {
  'use strict';

  const PBKDF2_ITERATIONS = 210000;
  const CANARY = 'VAULT_OTP_VERIFIED_V1';

  const STORAGE_KEYS = {
    META: 'vault_meta_v1',
    PLAIN_ACCOUNTS: 'vault_plain_accounts_v1',
    SETTINGS: 'vault_settings_v1',
    SESSION_KEY: 'vault_session_unlock_v1'
  };

  const DEFAULT_SETTINGS = {
    theme: 'auto', // 'auto' | 'light' | 'dark'
    hideCodes: false,
    autoCopyOnFill: true,
    compactMode: false
  };

  function bytesToBase64(bytes) {
    if (typeof btoa === 'function') {
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary);
    }
    return Buffer.from(bytes).toString('base64');
  }

  function base64ToBytes(b64) {
    if (typeof atob === 'function') {
      const binary = atob(b64);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  async function deriveAesKey(password, saltBytes, extractable = true) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(String(password)),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt']
    );
  }

  async function importRawAesKey(rawKeyB64) {
    const keyBytes = base64ToBytes(rawKeyB64);
    return crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function exportRawAesKey(aesKey) {
    const raw = await crypto.subtle.exportKey('raw', aesKey);
    return bytesToBase64(new Uint8Array(raw));
  }

  async function encryptWithAesKey(aesKey, payloadObj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(payloadObj));
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encoded
    );
    return {
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf))
    };
  }

  async function decryptWithAesKey(aesKey, ivB64, ciphertextB64) {
    const iv = base64ToBytes(ivB64);
    const cipherBytes = base64ToBytes(ciphertextB64);
    let plainBuf;
    try {
      plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        cipherBytes
      );
    } catch (_) {
      throw new Error('Mật khẩu không chính xác hoặc dữ liệu đã bị thay đổi.');
    }
    const decoded = new TextDecoder('utf-8').decode(plainBuf);
    const obj = JSON.parse(decoded);
    if (!obj || obj.canary !== CANARY || !Array.isArray(obj.accounts)) {
      throw new Error('Xác thực dữ liệu giải mã thất bại.');
    }
    return obj.accounts;
  }

  async function encryptBackupWithPassword(accounts, password) {
    if (!password || String(password).length < 4) {
      throw new Error('Mật khẩu sao lưu cần ít nhất 4 ký tự.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveAesKey(password, salt, false);
    const { iv, ciphertext } = await encryptWithAesKey(key, {
      canary: CANARY,
      accounts
    });
    return {
      vaultOtpEncrypted: true,
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      cipher: 'AES-256-GCM',
      exportedAt: new Date().toISOString(),
      accountCount: accounts.length,
      salt: bytesToBase64(salt),
      iv,
      ciphertext
    };
  }

  async function decryptBackupWithPassword(backupObj, password) {
    if (!backupObj || !backupObj.salt || !backupObj.iv || !backupObj.ciphertext) {
      throw new Error('File sao lưu mã hóa không đúng định dạng.');
    }
    const salt = base64ToBytes(backupObj.salt);
    const iterations = Number(backupObj.iterations) || PBKDF2_ITERATIONS;
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(String(password)),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    return decryptWithAesKey(aesKey, backupObj.iv, backupObj.ciphertext);
  }

  // --- Chrome Storage Helpers (falls back to in-memory map for Node unit tests) ---
  const memoryLocal = Object.create(null);
  const memorySession = Object.create(null);

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  async function localGet(keys) {
    if (hasChromeStorage()) {
      return chrome.storage.local.get(keys);
    }
    const res = {};
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      if (memoryLocal[k] !== undefined) res[k] = memoryLocal[k];
    }
    return res;
  }

  async function localSet(items) {
    if (hasChromeStorage()) {
      return chrome.storage.local.set(items);
    }
    Object.assign(memoryLocal, items);
  }

  async function localRemove(keys) {
    if (hasChromeStorage()) {
      return chrome.storage.local.remove(keys);
    }
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) delete memoryLocal[k];
  }

  async function sessionGet(key) {
    if (hasChromeStorage() && chrome.storage.session) {
      const res = await chrome.storage.session.get(key);
      return res[key];
    }
    return memorySession[key];
  }

  async function sessionSet(key, value) {
    if (hasChromeStorage() && chrome.storage.session) {
      return chrome.storage.session.set({ [key]: value });
    }
    memorySession[key] = value;
  }

  async function sessionRemove(key) {
    if (hasChromeStorage() && chrome.storage.session) {
      return chrome.storage.session.remove(key);
    }
    delete memorySession[key];
  }

  async function getSettings() {
    const data = await localGet(STORAGE_KEYS.SETTINGS);
    return Object.assign({}, DEFAULT_SETTINGS, data[STORAGE_KEYS.SETTINGS] || {});
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const updated = Object.assign({}, current, partial);
    await localSet({ [STORAGE_KEYS.SETTINGS]: updated });
    return updated;
  }

  async function getVaultState() {
    const data = await localGet([STORAGE_KEYS.META, STORAGE_KEYS.PLAIN_ACCOUNTS]);
    const meta = data[STORAGE_KEYS.META] || { version: 1, encrypted: false, autoLockMinutes: 30 };

    if (!meta.encrypted) {
      const accounts = Array.isArray(data[STORAGE_KEYS.PLAIN_ACCOUNTS])
        ? data[STORAGE_KEYS.PLAIN_ACCOUNTS]
        : [];
      return {
        encrypted: false,
        locked: false,
        autoLockMinutes: meta.autoLockMinutes ?? 30,
        accounts
      };
    }

    // Check RAM session key
    const session = await sessionGet(STORAGE_KEYS.SESSION_KEY);
    if (session && session.rawKeyB64) {
      const expired =
        session.expiresAt !== null &&
        session.expiresAt !== undefined &&
        Date.now() > session.expiresAt;

      if (expired) {
        await sessionRemove(STORAGE_KEYS.SESSION_KEY);
      } else {
        try {
          const aesKey = await importRawAesKey(session.rawKeyB64);
          const accounts = await decryptWithAesKey(aesKey, meta.iv, meta.ciphertext);
          return {
            encrypted: true,
            locked: false,
            autoLockMinutes: meta.autoLockMinutes ?? 30,
            accounts
          };
        } catch (_) {
          await sessionRemove(STORAGE_KEYS.SESSION_KEY);
        }
      }
    }

    return {
      encrypted: true,
      locked: true,
      autoLockMinutes: meta.autoLockMinutes ?? 30,
      accounts: []
    };
  }

  async function unlockVault(password) {
    const data = await localGet(STORAGE_KEYS.META);
    const meta = data[STORAGE_KEYS.META];
    if (!meta || !meta.encrypted) {
      return getVaultState();
    }

    const salt = base64ToBytes(meta.salt);
    const aesKey = await deriveAesKey(password, salt, true);
    const accounts = await decryptWithAesKey(aesKey, meta.iv, meta.ciphertext);
    const rawKeyB64 = await exportRawAesKey(aesKey);

    const mins = meta.autoLockMinutes ?? 30;
    const expiresAt = mins > 0 ? Date.now() + mins * 60 * 1000 : mins === 0 ? Date.now() + 15000 : null;

    await sessionSet(STORAGE_KEYS.SESSION_KEY, {
      rawKeyB64,
      expiresAt
    });

    return {
      encrypted: true,
      locked: false,
      autoLockMinutes: mins,
      accounts
    };
  }

  async function lockVault() {
    await sessionRemove(STORAGE_KEYS.SESSION_KEY);
  }

  async function saveAccounts(accounts) {
    const data = await localGet(STORAGE_KEYS.META);
    const meta = data[STORAGE_KEYS.META] || { version: 1, encrypted: false, autoLockMinutes: 30 };

    if (!meta.encrypted) {
      await localSet({
        [STORAGE_KEYS.META]: {
          version: 1,
          encrypted: false,
          autoLockMinutes: meta.autoLockMinutes ?? 30,
          updatedAt: Date.now()
        },
        [STORAGE_KEYS.PLAIN_ACCOUNTS]: accounts
      });
      return;
    }

    const session = await sessionGet(STORAGE_KEYS.SESSION_KEY);
    if (!session || !session.rawKeyB64) {
      const err = new Error('Kho mã đang bị khóa. Vui lòng mở khóa trước khi thêm hoặc chỉnh sửa.');
      err.code = 'VAULT_LOCKED';
      throw err;
    }

    const aesKey = await importRawAesKey(session.rawKeyB64);
    const { iv, ciphertext } = await encryptWithAesKey(aesKey, {
      canary: CANARY,
      accounts
    });

    await localSet({
      [STORAGE_KEYS.META]: Object.assign({}, meta, {
        iv,
        ciphertext,
        updatedAt: Date.now()
      })
    });
    await localRemove(STORAGE_KEYS.PLAIN_ACCOUNTS);
  }

  async function enableMasterPassword(password, autoLockMinutes = 30) {
    if (!password || String(password).length < 4) {
      throw new Error('Mật khẩu bảo vệ cần có ít nhất 4 ký tự.');
    }
    const state = await getVaultState();
    if (state.locked) {
      throw new Error('Vui lòng mở khóa kho hiện tại trước khi đổi mật khẩu.');
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const aesKey = await deriveAesKey(password, salt, true);
    const { iv, ciphertext } = await encryptWithAesKey(aesKey, {
      canary: CANARY,
      accounts: state.accounts
    });
    const rawKeyB64 = await exportRawAesKey(aesKey);
    const expiresAt = autoLockMinutes > 0 ? Date.now() + autoLockMinutes * 60 * 1000 : null;

    await localSet({
      [STORAGE_KEYS.META]: {
        version: 1,
        encrypted: true,
        salt: bytesToBase64(salt),
        iv,
        ciphertext,
        autoLockMinutes,
        updatedAt: Date.now()
      }
    });
    await localRemove(STORAGE_KEYS.PLAIN_ACCOUNTS);
    await sessionSet(STORAGE_KEYS.SESSION_KEY, { rawKeyB64, expiresAt });
  }

  async function disableMasterPassword(currentPassword) {
    const data = await localGet(STORAGE_KEYS.META);
    const meta = data[STORAGE_KEYS.META];
    if (!meta || !meta.encrypted) return;

    // Verify current password explicitly before removing protection
    const salt = base64ToBytes(meta.salt);
    const aesKey = await deriveAesKey(currentPassword, salt, false);
    const accounts = await decryptWithAesKey(aesKey, meta.iv, meta.ciphertext);

    await localSet({
      [STORAGE_KEYS.META]: {
        version: 1,
        encrypted: false,
        autoLockMinutes: 30,
        updatedAt: Date.now()
      },
      [STORAGE_KEYS.PLAIN_ACCOUNTS]: accounts
    });
    await sessionRemove(STORAGE_KEYS.SESSION_KEY);
  }

  async function mergeImportedAccounts(newAccounts) {
    const OTP = root.VaultOTP || (typeof require === 'function' ? require('./otp.js') : null);
    const state = await getVaultState();
    if (state.locked) {
      const err = new Error('Kho mã đang khóa. Hãy nhập mật khẩu mở khóa trước khi thêm mã mới.');
      err.code = 'VAULT_LOCKED';
      throw err;
    }

    const existing = state.accounts.slice();
    const seen = new Set(existing.map((a) => OTP.accountFingerprint(a)));
    let added = 0;
    let skipped = 0;
    const addedItems = [];

    for (const rawAcc of newAccounts) {
      const norm = OTP.normalizeAccount(rawAcc);
      const fp = OTP.accountFingerprint(norm);
      if (seen.has(fp)) {
        skipped++;
      } else {
        seen.add(fp);
        existing.push(norm);
        addedItems.push(norm);
        added++;
      }
    }

    if (added > 0) {
      await saveAccounts(existing);
    }

    return { added, skipped, total: existing.length, addedItems, accounts: existing };
  }

  const api = {
    STORAGE_KEYS,
    PBKDF2_ITERATIONS,
    getSettings,
    saveSettings,
    getVaultState,
    unlockVault,
    lockVault,
    saveAccounts,
    enableMasterPassword,
    disableMasterPassword,
    mergeImportedAccounts,
    encryptBackupWithPassword,
    decryptBackupWithPassword
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VaultCrypto = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
