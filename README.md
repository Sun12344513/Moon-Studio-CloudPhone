# Moon Studio CloudPhone

Nền tảng điện thoại Android 15 trên trình duyệt web, vận hành bằng QEMU và quản lý máy ảo toàn diện thuộc hệ sinh thái **Moon Studio**.

## Kiến trúc thực tế
- **Frontend**: React 19, Vite, Tailwind CSS v4, PWA (`manifest.json`, `sw.js`), WebSocket real-time client.
- **Backend**: Node.js + Express + `ws` WebSocket server (cùng cổng `3000`).
- **Lưu trữ bền vững**: `./data/db.json` (ghi nguyên tử atomic rename), `./data/vms/<vmId>/storage/emulated/0/`, `./data/vms/<vmId>/logs/vm.log`, `./data/vms/<vmId>/root-policy.json`, `./data/backups/`.
- **Ảo hóa Android 15 & QEMU (NO KVM ưu tiên)**: Tự động dò môi trường (OS, CPU, RAM, ổ đĩa, Docker, Node, npm, Bun, QEMU, TCG, KVM tùy chọn, `DATA_DIR`, `ADB`, `VM_WORKER_URL`). Ưu tiên chế độ **QEMU TCG (NO KVM)** tương thích VPS/Cloud/Container/máy cá nhân; khi có KVM sẽ dùng như tùy chọn tăng tốc. Khi thiếu QEMU hoặc image Android 15, hệ thống trả mã lỗi thân thiện `MS-VM-001` cho người dùng và ghi nguyên nhân gốc cho Admin trong trang **System Diagnostics**.
- **Tài liệu & Điều khoản tích hợp**: `/docs` (24 nhóm tài liệu kỹ thuật bám sát mã nguồn thực tế) và `/terms` (10 mục điều khoản & chính sách có thể chỉnh sửa bởi Admin).
- **Lưu ý minh bạch về firmware**: Nền tảng ưu tiên Android 15 AOSP (cấu hình phần cứng kiểu Google Pixel) theo giấy phép phân phối hợp pháp; không quảng cáo là firmware Google Pixel độc quyền chính thức.

## Khởi chạy linh hoạt (Không bắt buộc Docker)

```bash
cp .env.example .env
# Tự nhận diện Docker (nếu chạy được) -> Bun -> Node native -> npm dev
bash scripts/start.sh
```

Nếu muốn cài đặt QEMU + image Android 15 AOSP trên máy chủ Linux (hỗ trợ cả có và không có KVM):
```bash
bash scripts/setup-android-qemu.sh
```

Hoặc dùng Docker Compose khi máy chủ có sẵn Docker:
```bash
docker compose up -d --build
```

Sau khi ứng dụng chạy, mở `http://localhost:3000`. Kiểm tra trạng thái qua:
```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/system/capabilities
```

## Chạy ở môi trường phát triển
```bash
npm install
npm run dev
```

## Kiểm thử đơn vị
```bash
npx tsx --test src/shared/validation.test.ts server/apkInspector.test.ts server/adapters/runtimeAdapter.test.ts
```

## Tài khoản Quản trị chính
- Email quản trị mặc định: `thienanaccphu12@gmail.com` (không lưu cứng trong `.env.example`; vai trò tài khoản được đồng bộ trên Firebase Firestore).
- Các tài khoản chủ sở hữu (owner/admin) được bảo tồn khi xác thực email qua Firebase: `thienan291006@gmail.com`, `thienan12344501@gmail.com`.
- Không có mật khẩu Admin cố định trong mã nguồn. Hãy đăng nhập qua Google/Firebase đã xác thực, đặt `ADMIN_PASSCODE` trong `.env`, hoặc sử dụng màn hình thiết lập Admin lần đầu trên giao diện đăng nhập.

## Hỗ trợ
- Support Ticket trực tiếp trong ứng dụng (lưu vào cơ sở dữ liệu và gửi thông báo cho Admin).
- Email hỗ trợ: `thienanaccphu12@gmail.com` (thời gian phản hồi dự kiến 7–30 ngày, một số trường hợp có thể lên đến 3 tháng).
