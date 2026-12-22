/**
 * VaultOTP Core — RFC 4226 (HOTP), RFC 6238 (TOTP), Base32,
 * otpauth:// URI parser/builder, and Google Authenticator otpauth-migration:// Protobuf decoder.
 * 100% offline, zero external dependencies, Web Crypto API native.
 */
(function (root) {
  'use strict';

  const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const BASE32_LOOKUP = Object.create(null);
  for (let i = 0; i < BASE32_ALPHABET.length; i++) {
    BASE32_LOOKUP[BASE32_ALPHABET[i]] = i;
  }

  const AVATAR_COLORS = [
    '#059669', '#2563EB', '#7C3AED', '#DB2777',
    '#D97706', '#0891B2', '#4F46E5', '#DC2626',
    '#0D9488', '#9333EA'
  ];

  const KNOWN_BRAND_DOMAINS = {
    github: ['github.com', 'gist.github.com'],
    google: ['google.com', 'gmail.com', 'youtube.com', 'google.com.vn'],
    gmail: ['google.com', 'gmail.com'],
    facebook: ['facebook.com', 'fb.com', 'messenger.com', 'meta.com'],
    meta: ['facebook.com', 'instagram.com', 'meta.com', 'threads.net'],
    instagram: ['instagram.com'],
    microsoft: ['microsoft.com', 'live.com', 'outlook.com', 'office.com', 'azure.com'],
    outlook: ['live.com', 'outlook.com', 'office.com'],
    aws: ['aws.amazon.com', 'console.aws.amazon.com', 'signin.aws.amazon.com'],
    amazon: ['amazon.com', 'aws.amazon.com'],
    discord: ['discord.com', 'discordapp.com'],
    cloudflare: ['cloudflare.com', 'dash.cloudflare.com'],
    binance: ['binance.com'],
    coinbase: ['coinbase.com'],
    gitlab: ['gitlab.com'],
    bitbucket: ['bitbucket.org', 'atlassian.com'],
    atlassian: ['atlassian.com', 'bitbucket.org'],
    npm: ['npmjs.com'],
    docker: ['docker.com', 'hub.docker.com'],
    digitalocean: ['digitalocean.com'],
    vercel: ['vercel.com'],
    netlify: ['netlify.com'],
    supabase: ['supabase.com'],
    stripe: ['stripe.com', 'dashboard.stripe.com'],
    paypal: ['paypal.com'],
    dropbox: ['dropbox.com'],
    slack: ['slack.com'],
    notion: ['notion.so', 'notion.com'],
    figma: ['figma.com'],
    openai: ['openai.com', 'chatgpt.com'],
    anthropic: ['anthropic.com', 'claude.ai'],
    claude: ['claude.ai', 'anthropic.com'],
    twitter: ['twitter.com', 'x.com'],
    x: ['x.com', 'twitter.com'],
    reddit: ['reddit.com'],
    twitch: ['twitch.tv'],
    steam: ['steampowered.com', 'steamcommunity.com'],
    epic: ['epicgames.com'],
    apple: ['apple.com', 'icloud.com'],
    proton: ['proton.me', 'protonmail.com'],
    bitwarden: ['bitwarden.com'],
    zalo: ['zalo.me', 'zadn.vn'],
    shopee: ['shopee.vn', 'shopee.com'],
    tiktok: ['tiktok.com'],
    linkedin: ['linkedin.com']
  };

  function pickColorForText(str) {
    const s = String(str || 'OTP');
    let hash = 0;
    for (let i = 0; i < s.length; i++) {
      hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    }
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function cleanBase32(input) {
    if (typeof input !== 'string') {
      throw new Error('Mã bí mật (Secret Key) không hợp lệ.');
    }
    const cleaned = input.replace(/[\s\-=]+/g, '').toUpperCase();
    if (!cleaned) {
      throw new Error('Mã bí mật (Secret Key) không được để trống.');
    }
    for (let i = 0; i < cleaned.length; i++) {
      if (BASE32_LOOKUP[cleaned[i]] === undefined) {
        throw new Error(`Ký tự "${cleaned[i]}" không hợp lệ trong mã Base32 (chỉ gồm A-Z và 2-7).`);
      }
    }
    return cleaned;
  }

  function base32ToBytes(base32Input) {
    const cleaned = cleanBase32(base32Input);
    const output = new Uint8Array(Math.floor((cleaned.length * 5) / 8));
    let buffer = 0;
    let bitsLeft = 0;
    let index = 0;

    for (let i = 0; i < cleaned.length; i++) {
      buffer = (buffer << 5) | BASE32_LOOKUP[cleaned[i]];
      bitsLeft += 5;
      if (bitsLeft >= 8) {
        bitsLeft -= 8;
        output[index++] = (buffer >> bitsLeft) & 0xff;
      }
    }
    return output;
  }

  function bytesToBase32(bytes) {
    if (!bytes || bytes.length === 0) return '';
    let result = '';
    let buffer = 0;
    let bitsLeft = 0;

    for (let i = 0; i < bytes.length; i++) {
      buffer = (buffer << 8) | (bytes[i] & 0xff);
      bitsLeft += 8;
      while (bitsLeft >= 5) {
        bitsLeft -= 5;
        result += BASE32_ALPHABET[(buffer >> bitsLeft) & 0x1f];
      }
    }
    if (bitsLeft > 0) {
      result += BASE32_ALPHABET[(buffer << (5 - bitsLeft)) & 0x1f];
    }
    return result;
  }

  function normalizeAlgorithm(algo) {
    const upper = String(algo || 'SHA-1').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (upper === 'SHA1' || upper === '') return 'SHA-1';
    if (upper === 'SHA256') return 'SHA-256';
    if (upper === 'SHA512') return 'SHA-512';
    throw new Error(`Thuật toán băm "${algo}" không được hỗ trợ (hỗ trợ SHA-1, SHA-256, SHA-512).`);
  }

  async function generateHOTP(secretBase32, counter, options = {}) {
    const digits = Number(options.digits) || 6;
    const algorithm = normalizeAlgorithm(options.algorithm);
    const keyBytes = base32ToBytes(secretBase32);
    if (keyBytes.length === 0) {
      throw new Error('Mã bí mật (Secret Key) quá ngắn.');
    }

    const counterBytes = new Uint8Array(8);
    let c = BigInt(Math.max(0, Math.floor(Number(counter) || 0)));
    for (let i = 7; i >= 0; i--) {
      counterBytes[i] = Number(c & 0xffn);
      c >>= 8n;
    }

    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'HMAC', hash: { name: algorithm } },
      false,
      ['sign']
    );

    const signature = await crypto.subtle.sign('HMAC', cryptoKey, counterBytes);
    const hmac = new Uint8Array(signature);
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);

    const mod = Math.pow(10, digits);
    return String(binary % mod).padStart(digits, '0');
  }

  async function generateTOTP(secretBase32, options = {}) {
    const digits = Number(options.digits) || 6;
    const period = Math.max(5, Number(options.period) || 30);
    const algorithm = normalizeAlgorithm(options.algorithm);
    const timestamp = options.timestamp !== undefined ? Number(options.timestamp) : Date.now();

    const epochSeconds = Math.floor(timestamp / 1000);
    const counter = Math.floor(epochSeconds / period);
    const elapsed = epochSeconds % period;
    const remaining = period - elapsed;
    const code = await generateHOTP(secretBase32, counter, { digits, algorithm });

    return {
      code,
      formattedCode: formatOtpCode(code),
      remaining,
      period,
      progress: remaining / period,
      counter
    };
  }

  function formatOtpCode(code) {
    const s = String(code || '');
    if (s.length === 6) return `${s.slice(0, 3)} ${s.slice(3)}`;
    if (s.length === 8) return `${s.slice(0, 4)} ${s.slice(4)}`;
    if (s.length === 7) return `${s.slice(0, 3)} ${s.slice(3)}`;
    return s;
  }

  function splitIssuerAndAccount(rawLabel, explicitIssuer) {
    let label = String(rawLabel || '').trim();
    let issuer = String(explicitIssuer || '').trim();
    let accountName = label;

    const colonIdx = label.indexOf(':');
    if (colonIdx > 0) {
      const prefix = label.slice(0, colonIdx).trim();
      const rest = label.slice(colonIdx + 1).trim();
      if (!issuer) {
        issuer = prefix;
      }
      accountName = rest || prefix;
    } else if (!issuer && label.includes(' - ')) {
      const parts = label.split(' - ');
      issuer = parts[0].trim();
      accountName = parts.slice(1).join(' - ').trim();
    }

    if (!issuer && accountName) {
      issuer = accountName;
      accountName = '';
    }

    return {
      issuer: issuer || 'Tài khoản',
      accountName: accountName || ''
    };
  }

  function parseSingleOtpAuthUri(uri) {
    const trimmed = String(uri || '').trim();
    const match = trimmed.match(/^otpauth:\/\/(totp|hotp)\/([^?#]*)(?:\?([^#]*))?/i);
    if (!match) {
      throw new Error('Định dạng đường dẫn otpauth:// không hợp lệ.');
    }

    const type = match[1].toLowerCase();
    let rawLabel = '';
    try {
      rawLabel = decodeURIComponent(match[2].replace(/\+/g, '%20'));
    } catch (_) {
      rawLabel = match[2];
    }
    rawLabel = rawLabel.replace(/^\/+/, '');

    const params = new URLSearchParams(match[3] || '');
    const secretParam = params.get('secret');
    if (!secretParam) {
      throw new Error('Thiếu tham số mã bí mật (secret) trong mã QR.');
    }

    const secret = cleanBase32(secretParam);
    const explicitIssuer = params.get('issuer') || '';
    const { issuer, accountName } = splitIssuerAndAccount(rawLabel, explicitIssuer);
    const algorithm = normalizeAlgorithm(params.get('algorithm') || 'SHA-1');

    const rawDigits = Number(params.get('digits') || 6);
    const digits = [6, 7, 8].includes(rawDigits) ? rawDigits : 6;

    const rawPeriod = Number(params.get('period') || 30);
    const period = rawPeriod >= 5 && rawPeriod <= 300 ? rawPeriod : 30;

    const counter = Math.max(0, Math.floor(Number(params.get('counter') || 0)));

    return normalizeAccount({
      type,
      issuer,
      accountName,
      secret,
      algorithm,
      digits,
      period,
      counter
    });
  }

  function base64ToBytes(b64Input) {
    let b64 = String(b64Input || '')
      .trim()
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .replace(/\s+/g, '');
    while (b64.length % 4 !== 0) {
      b64 += '=';
    }
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  function readVarint(buf, offset) {
    let result = 0n;
    let shift = 0n;
    let pos = offset;
    while (pos < buf.length) {
      const byte = buf[pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return { value: result, nextOffset: pos };
      }
      shift += 7n;
      if (shift > 70n) {
        throw new Error('Dữ liệu Protobuf varint bị lỗi.');
      }
    }
    throw new Error('Dữ liệu Protobuf kết thúc bất ngờ.');
  }

  function decodeMigrationOtpParameters(buf) {
    const decoder = new TextDecoder('utf-8');
    let secretBytes = null;
    let rawName = '';
    let rawIssuer = '';
    let algoEnum = 1;
    let digitsEnum = 1;
    let typeEnum = 2;
    let counter = 0;

    let pos = 0;
    while (pos < buf.length) {
      const tagInfo = readVarint(buf, pos);
      pos = tagInfo.nextOffset;
      const tag = Number(tagInfo.value);
      const fieldNo = tag >>> 3;
      const wireType = tag & 0x07;

      if (wireType === 0) {
        const v = readVarint(buf, pos);
        pos = v.nextOffset;
        const num = Number(v.value);
        if (fieldNo === 4) algoEnum = num;
        else if (fieldNo === 5) digitsEnum = num;
        else if (fieldNo === 6) typeEnum = num;
        else if (fieldNo === 7) counter = Math.max(0, num);
      } else if (wireType === 2) {
        const lenInfo = readVarint(buf, pos);
        pos = lenInfo.nextOffset;
        const len = Number(lenInfo.value);
        if (len < 0 || pos + len > buf.length) {
          throw new Error('Độ dài trường Protobuf vượt quá giới hạn.');
        }
        const slice = buf.subarray(pos, pos + len);
        pos += len;
        if (fieldNo === 1) secretBytes = slice;
        else if (fieldNo === 2) rawName = decoder.decode(slice);
        else if (fieldNo === 3) rawIssuer = decoder.decode(slice);
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        throw new Error(`Kiểu dữ liệu Protobuf không xác định (wireType=${wireType}).`);
      }
    }

    if (!secretBytes || secretBytes.length === 0) {
      return null;
    }

    if (algoEnum === 4) {
      throw new Error(`Tài khoản "${rawIssuer || rawName}" dùng thuật toán MD5 cũ không được hỗ trợ bởi WebCrypto.`);
    }

    const algorithm = algoEnum === 2 ? 'SHA-256' : algoEnum === 3 ? 'SHA-512' : 'SHA-1';
    const digits = digitsEnum === 2 ? 8 : 6;
    const type = typeEnum === 1 ? 'hotp' : 'totp';
    const secret = bytesToBase32(secretBytes);
    const { issuer, accountName } = splitIssuerAndAccount(rawName, rawIssuer);

    return normalizeAccount({
      type,
      issuer,
      accountName,
      secret,
      algorithm,
      digits,
      period: 30,
      counter
    });
  }

  function parseGoogleMigrationUri(uri) {
    const trimmed = String(uri || '').trim();
    if (!/^otpauth-migration:\/\/offline\?/i.test(trimmed)) {
      throw new Error('Đường dẫn chuyển dữ liệu Google Authenticator không hợp lệ.');
    }

    const qIndex = trimmed.indexOf('?');
    const query = trimmed.slice(qIndex + 1);
    const dataMatch = query.match(/(?:^|&)data=([^&]+)/);
    if (!dataMatch) {
      throw new Error('Không tìm thấy dữ liệu (data) trong mã QR Google Authenticator.');
    }

    let rawData = dataMatch[1];
    try {
      rawData = decodeURIComponent(rawData);
    } catch (_) {
      // Keep rawData as-is if already decoded
    }

    const payloadBytes = base64ToBytes(rawData);
    const accounts = [];
    let pos = 0;

    while (pos < payloadBytes.length) {
      const tagInfo = readVarint(payloadBytes, pos);
      pos = tagInfo.nextOffset;
      const tag = Number(tagInfo.value);
      const fieldNo = tag >>> 3;
      const wireType = tag & 0x07;

      if (wireType === 2) {
        const lenInfo = readVarint(payloadBytes, pos);
        pos = lenInfo.nextOffset;
        const len = Number(lenInfo.value);
        if (len < 0 || pos + len > payloadBytes.length) {
          throw new Error('Dữ liệu gói Google Authenticator bị hỏng.');
        }
        const slice = payloadBytes.subarray(pos, pos + len);
        pos += len;
        if (fieldNo === 1) {
          const acc = decodeMigrationOtpParameters(slice);
          if (acc) accounts.push(acc);
        }
      } else if (wireType === 0) {
        const v = readVarint(payloadBytes, pos);
        pos = v.nextOffset;
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        throw new Error('Cấu trúc gói Google Authenticator không hợp lệ.');
      }
    }

    if (accounts.length === 0) {
      throw new Error('Không tìm thấy tài khoản nào trong mã QR chuyển dữ liệu.');
    }
    return accounts;
  }

  function normalizeAccount(raw) {
    const secret = cleanBase32(raw.secret);
    const issuer = String(raw.issuer || 'Tài khoản').trim() || 'Tài khoản';
    const accountName = String(raw.accountName || '').trim();
    const type = String(raw.type || 'totp').toLowerCase() === 'hotp' ? 'hotp' : 'totp';
    const algorithm = normalizeAlgorithm(raw.algorithm || 'SHA-1');
    const digits = [6, 7, 8].includes(Number(raw.digits)) ? Number(raw.digits) : 6;
    const period = Math.max(5, Math.min(300, Number(raw.period) || 30));
    const counter = Math.max(0, Math.floor(Number(raw.counter) || 0));

    return {
      id: raw.id || generateId(),
      type,
      issuer,
      accountName,
      secret,
      algorithm,
      digits,
      period,
      counter,
      pinned: Boolean(raw.pinned),
      color: raw.color || pickColorForText(issuer),
      createdAt: Number(raw.createdAt) || Date.now()
    };
  }

  function parseOtpInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) {
      throw new Error('Không có dữ liệu đầu vào.');
    }

    // 1. Check JSON format (VaultOTP plain JSON, Aegis, 2FAS, Bitwarden style arrays)
    if (text.startsWith('{') || text.startsWith('[')) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        throw new Error('File hoặc dữ liệu JSON không đúng cú pháp.');
      }

      if (parsed && parsed.vaultOtpEncrypted === true) {
        const err = new Error('ENCRYPTED_BACKUP');
        err.code = 'ENCRYPTED_BACKUP';
        err.payload = parsed;
        throw err;
      }

      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.accounts)
          ? parsed.accounts
          : Array.isArray(parsed.services)
            ? parsed.services
            : (parsed.db && Array.isArray(parsed.db.entries))
              ? parsed.db.entries
              : null;

      if (!list) {
        throw new Error('Không nhận diện được cấu trúc danh sách tài khoản trong JSON.');
      }

      const results = [];
      for (const item of list) {
        if (typeof item === 'string') {
          results.push(...parseOtpInput(item));
          continue;
        }
        // Support standard VaultOTP, Aegis (item.info.secret), 2FAS (item.secret, item.otp)
        const secret = item.secret || (item.info && item.info.secret);
        if (!secret) continue;
        const issuer = item.issuer || item.name || 'Tài khoản';
        const accountName = item.accountName !== undefined
          ? item.accountName
          : (item.otp && item.otp.account) || (item.info && item.name !== item.issuer ? item.name : '');
        const algo = item.algorithm || (item.info && item.info.algo) || (item.otp && item.otp.algorithm) || 'SHA-1';
        const digits = item.digits || (item.info && item.info.digits) || (item.otp && item.otp.digits) || 6;
        const period = item.period || (item.info && item.info.period) || (item.otp && item.otp.period) || 30;
        const type = item.type || (item.otp && item.otp.tokenType) || 'totp';
        const counter = item.counter || (item.info && item.info.counter) || 0;

        results.push(normalizeAccount({
          id: item.id,
          type,
          issuer,
          accountName,
          secret,
          algorithm: algo,
          digits,
          period,
          counter,
          pinned: item.pinned,
          color: item.color,
          createdAt: item.createdAt
        }));
      }

      if (results.length === 0) {
        throw new Error('Không tìm thấy mã 2FA hợp lệ nào trong dữ liệu JSON.');
      }
      return results;
    }

    // 2. Line-by-line otpauth:// or otpauth-migration:// URIs
    const lines = text
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter(Boolean);

    const accounts = [];
    for (const line of lines) {
      if (/^otpauth-migration:\/\/offline\?/i.test(line)) {
        accounts.push(...parseGoogleMigrationUri(line));
      } else if (/^otpauth:\/\/(totp|hotp)\//i.test(line)) {
        accounts.push(parseSingleOtpAuthUri(line));
      }
    }

    if (accounts.length > 0) {
      return accounts;
    }

    throw new Error('Nội dung mã QR hoặc URI không phải là mã xác thực 2 lớp (otpauth://).');
  }

  function bytesToBase64UrlEncoded(bytes) {
    let b64 = '';
    if (typeof btoa === 'function') {
      let bin = '';
      for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      b64 = btoa(bin);
    } else {
      b64 = Buffer.from(bytes).toString('base64');
    }
    return encodeURIComponent(b64);
  }

  function encodeProtobufVarint(num) {
    const out = [];
    let n = BigInt(Math.max(0, Math.floor(Number(num) || 0)));
    while (n >= 0x80n) {
      out.push(Number((n & 0x7fn) | 0x80n));
      n >>= 7n;
    }
    out.push(Number(n));
    return new Uint8Array(out);
  }

  function concatUint8Arrays(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const res = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
      res.set(a, offset);
      offset += a.length;
    }
    return res;
  }

  function encodeLengthDelimitedField(fieldNo, payloadBytes) {
    const tag = encodeProtobufVarint((fieldNo << 3) | 2);
    const len = encodeProtobufVarint(payloadBytes.length);
    return concatUint8Arrays([tag, len, payloadBytes]);
  }

  function encodeVarintField(fieldNo, value) {
    const tag = encodeProtobufVarint((fieldNo << 3) | 0);
    const val = encodeProtobufVarint(value);
    return concatUint8Arrays([tag, val]);
  }

  /**
   * Builds official Google Authenticator compatible otpauth-migration://offline?data=... URIs
   * Splits into batches (default 8 accounts/QR) so QR density remains crisp & fast to scan on phones.
   */
  function buildGoogleMigrationUris(accounts, batchSize = 8) {
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw new Error('Hãy chọn ít nhất 1 tài khoản để tạo mã QR chuyển sang điện thoại.');
    }
    const enc = new TextEncoder();
    const size = Math.max(1, Math.min(15, Number(batchSize) || 8));
    const chunks = [];
    for (let i = 0; i < accounts.length; i += size) {
      chunks.push(accounts.slice(i, i + size));
    }

    const batchId = Math.floor(Math.random() * 0x7fffffff);
    const uris = [];

    for (let bIdx = 0; bIdx < chunks.length; bIdx++) {
      const group = chunks[bIdx];
      const msgParts = [];

      for (const rawAcc of group) {
        const acc = normalizeAccount(rawAcc);
        const secretBytes = base32ToBytes(acc.secret);
        const displayLabel = acc.accountName
          ? `${acc.issuer}:${acc.accountName}`
          : acc.issuer;

        const algoEnum = acc.algorithm === 'SHA-256' ? 2 : acc.algorithm === 'SHA-512' ? 3 : 1;
        const digitsEnum = acc.digits === 8 ? 2 : 1;
        const typeEnum = acc.type === 'hotp' ? 1 : 2;

        const paramParts = [
          encodeLengthDelimitedField(1, secretBytes),
          encodeLengthDelimitedField(2, enc.encode(displayLabel)),
          encodeLengthDelimitedField(3, enc.encode(acc.issuer)),
          encodeVarintField(4, algoEnum),
          encodeVarintField(5, digitsEnum),
          encodeVarintField(6, typeEnum)
        ];
        if (acc.type === 'hotp') {
          paramParts.push(encodeVarintField(7, acc.counter || 0));
        }

        const otpParamBytes = concatUint8Arrays(paramParts);
        msgParts.push(encodeLengthDelimitedField(1, otpParamBytes));
      }

      // version = 1, batch_size, batch_index, batch_id
      msgParts.push(encodeVarintField(2, 1));
      msgParts.push(encodeVarintField(3, chunks.length));
      msgParts.push(encodeVarintField(4, bIdx));
      msgParts.push(encodeVarintField(5, batchId));

      const fullPayload = concatUint8Arrays(msgParts);
      uris.push(`otpauth-migration://offline?data=${bytesToBase64UrlEncoded(fullPayload)}`);
    }

    return uris;
  }

  function buildOtpAuthUri(account) {
    const acc = normalizeAccount(account);
    const labelRaw = acc.accountName
      ? `${acc.issuer}:${acc.accountName}`
      : acc.issuer;
    const encodedLabel = encodeURIComponent(labelRaw).replace(/%3A/gi, ':');

    const params = new URLSearchParams();
    params.set('secret', acc.secret);
    params.set('issuer', acc.issuer);
    params.set('algorithm', acc.algorithm.replace('-', ''));
    params.set('digits', String(acc.digits));
    if (acc.type === 'hotp') {
      params.set('counter', String(acc.counter));
    } else {
      params.set('period', String(acc.period));
    }

    return `otpauth://${acc.type}/${encodedLabel}?${params.toString()}`;
  }

  function accountFingerprint(acc) {
    return [
      String(acc.type || 'totp').toLowerCase(),
      cleanBase32(acc.secret),
      String(acc.issuer || '').trim().toLowerCase(),
      String(acc.accountName || '').trim().toLowerCase()
    ].join('|');
  }

  function matchAccountToDomain(account, hostname) {
    if (!hostname || !account) return false;
    const host = String(hostname).toLowerCase().replace(/^www\./, '');
    if (!host || host.includes('newtab') || !host.includes('.')) return false;

    const issuerNorm = String(account.issuer || '').toLowerCase().trim();
    const accNorm = String(account.accountName || '').toLowerCase().trim();
    const combined = `${issuerNorm} ${accNorm}`;

    // Check explicit domain inside issuer or accountName (e.g. "github.com")
    if (issuerNorm.includes('.') && (host === issuerNorm || host.endsWith('.' + issuerNorm))) {
      return true;
    }

    // Check known brand map
    for (const [brand, domains] of Object.entries(KNOWN_BRAND_DOMAINS)) {
      const wordRegex = new RegExp(`(^|[^a-z0-9])${brand}([^a-z0-9]|$)`, 'i');
      if (wordRegex.test(combined)) {
        for (const d of domains) {
          if (host === d || host.endsWith('.' + d)) {
            return true;
          }
        }
      }
    }

    // Generic SLDs: e.g. dash.cloudflare.com -> tokens ["dash", "cloudflare"]
    const parts = host.split('.');
    const sld = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (sld && sld.length >= 3 && sld !== 'com' && sld !== 'net' && sld !== 'org' && sld !== 'gov') {
      const cleanIssuer = issuerNorm.replace(/[^a-z0-9]/g, '');
      if (cleanIssuer === sld || issuerNorm.split(/\s+/).includes(sld)) {
        return true;
      }
    }
    return false;
  }

  const api = {
    BASE32_ALPHABET,
    AVATAR_COLORS,
    pickColorForText,
    generateId,
    cleanBase32,
    base32ToBytes,
    bytesToBase32,
    normalizeAlgorithm,
    generateHOTP,
    generateTOTP,
    formatOtpCode,
    parseSingleOtpAuthUri,
    parseGoogleMigrationUri,
    buildGoogleMigrationUris,
    parseOtpInput,
    buildOtpAuthUri,
    normalizeAccount,
    accountFingerprint,
    matchAccountToDomain
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VaultOTP = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
