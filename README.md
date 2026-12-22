# VaultOTP — 2FA Authenticator cho Chrome (TOTP/HOTP, offline)

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Offline](https://img.shields.io/badge/100%25-offline-059669)
![AES-256-GCM](https://img.shields.io/badge/encryption-AES--256--GCM-7C3AED)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

Tiện ích Chrome quản lý mã xác thực 2 lớp ngay trên máy tính: quét QR trên trang web, tự động điền mã, chuyển tài khoản qua lại với Google Authenticator. Không máy chủ, không theo dõi, không gửi dữ liệu ra Internet.

> **English:** VaultOTP is an offline, open-source 2FA authenticator extension for Chrome (Manifest V3). TOTP/HOTP, on-page QR scanning, one-click autofill, Google Authenticator import/export, optional AES-256-GCM vault. No build step, no servers, no tracking. UI is in Vietnamese.

## Tính năng

- **Quét QR ngay trên trang web**: quét cả tab, hoặc kéo chuột khoanh vùng đúng mã QR.
- **Nhiều cách nhập**: dán ảnh chụp màn hình (`Ctrl + V`), kéo thả file ảnh, Webcam, nhập Secret Key, dán `otpauth://`.
- **Tự nhận diện trang web**: tài khoản khớp với website đang mở được đưa lên đầu; bấm **Điền** để nhập mã vào ô xác thực.
- **Google Authenticator 2 chiều**: nhập từ mã QR "Xuất tài khoản" và tạo mã QR để đưa ngược sang điện thoại.
- **TOTP và HOTP**: SHA-1 / SHA-256 / SHA-512, 6–8 chữ số.
- **Khóa bằng mật khẩu chính**: `PBKDF2-SHA256` (210.000 vòng) + `AES-256-GCM` qua WebCrypto, tự khóa sau thời gian chọn.
- **Sao lưu mã hóa** ra file `.vaultotp.json`.

## Cài đặt (30 giây)

1. Tải mã nguồn: bấm **Code → Download ZIP** rồi giải nén, hoặc `git clone`.
2. Mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển** (*Developer mode*).
3. Bấm **Tải tiện ích đã giải nén** (*Load unpacked*) và chọn thư mục vừa tải.
4. Ghim **VaultOTP** lên thanh công cụ, hoặc mở bằng `Alt + Shift + A`.

Không cần `npm install`, không cần build.

## Chuyển mã với Google Authenticator

**Điện thoại → Máy tính**

1. Trên điện thoại: Google Authenticator → **☰** → **Chuyển mã** (*Transfer codes*) → **Xuất mã** (*Export codes*).
2. Trên Chrome: VaultOTP → **Thêm** → **Điện thoại ↔ PC** → **Điện thoại → Máy tính**, rồi giơ mã QR trước Webcam.

**Máy tính → Điện thoại**

- Một tài khoản: bấm biểu tượng QR trên thẻ tài khoản rồi quét bằng điện thoại.
- Nhiều tài khoản: **Thêm** → **Điện thoại ↔ PC** → **Máy tính → Điện thoại**.

## Bảo mật

- **Mặc định dữ liệu chưa được mã hóa.** Hãy bật mật khẩu chính trong **Cài đặt** ngay sau khi cài.
- Quyền sử dụng: `storage`, `activeTab`, `scripting`. Tiện ích chỉ chạm vào trang web khi bạn thao tác.
- File **Xuất URI (.txt)** chứa Secret Key dạng chữ thường: đừng chia sẻ hay đưa lên đâu cả.
- Mã nguồn chưa được kiểm toán bảo mật độc lập. Hãy giữ mã khôi phục (recovery codes) của các dịch vụ quan trọng.

## Cấu trúc

```
background/   service worker (chụp và giải mã vùng QR)
content/      lớp phủ khoanh vùng QR
core/         OTP (RFC 4226/6238), kho mã hóa, xử lý QR
popup/        giao diện
vendor/       thư viện bên thứ ba
```

## Đóng góp

Mở [Issue](../../issues) để báo lỗi hoặc đề xuất tính năng, hoặc gửi Pull Request. Nếu thấy hữu ích, hãy tặng repo một ⭐.

## Giấy phép

[MIT](LICENSE). Thư viện đi kèm giữ giấy phép riêng: [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT).
