/**
 * VaultOTP MV3 Service Worker
 * Handles cropped screen QR capture & decoding when the popup closes for drag-selection.
 */
importScripts(
  '../vendor/jsQR.js',
  '../core/otp.js',
  '../core/crypto-vault.js',
  '../core/qr-utils.js'
);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'CAPTURE_AND_DECODE_CROP') {
    return false;
  }

  (async () => {
    try {
      const windowId = sender.tab ? sender.tab.windowId : chrome.windows.WINDOW_ID_CURRENT;
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      const qrText = await self.VaultQR.decodeQrFromDataUrl(dataUrl, message.cropRect);

      if (!qrText) {
        sendResponse({
          ok: false,
          error: 'Không nhận diện được mã QR trong vùng đã chọn.'
        });
        return;
      }

      const parsedAccounts = self.VaultOTP.parseOtpInput(qrText);
      const result = await self.VaultCrypto.mergeImportedAccounts(parsedAccounts);

      let firstCode = null;
      let formattedCode = null;
      const targetAcc = result.addedItems[0] || parsedAccounts[0];
      if (targetAcc) {
        if (targetAcc.type === 'hotp') {
          firstCode = await self.VaultOTP.generateHOTP(targetAcc.secret, targetAcc.counter, {
            digits: targetAcc.digits,
            algorithm: targetAcc.algorithm
          });
          formattedCode = self.VaultOTP.formatOtpCode(firstCode);
        } else {
          const totp = await self.VaultOTP.generateTOTP(targetAcc.secret, {
            digits: targetAcc.digits,
            period: targetAcc.period,
            algorithm: targetAcc.algorithm
          });
          firstCode = totp.code;
          formattedCode = totp.formattedCode;
        }
      }

      let msg = '';
      if (result.added > 1) {
        msg = `Đã nhập thành công ${result.added} tài khoản 2FA!`;
      } else if (result.added === 1) {
        const a = result.addedItems[0];
        msg = `Đã thêm: ${a.issuer}${a.accountName ? ' (' + a.accountName + ')' : ''}`;
      } else {
        const a = parsedAccounts[0];
        msg = `Tài khoản ${a.issuer} đã có sẵn trong VaultOTP`;
      }

      sendResponse({
        ok: true,
        added: result.added,
        skipped: result.skipped,
        message: msg,
        firstCode,
        formattedCode
      });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err && err.message ? err.message : 'Lỗi khi xử lý mã QR.'
      });
    }
  })();

  return true; // Keep message channel open for async response
});
