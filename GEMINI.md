# Project Rules - PCB Impedance Calculator

## Tech Stack & Architecture
- **Core:** Vanilla HTML5, CSS3, ES6 Modules (không dùng framework nặng, không cần bước build, chạy trực tiếp qua local HTTP server).
- **Cấu trúc module bắt buộc (tách biệt hoàn toàn logic và giao diện):**
  - `js/math.js`: Chỉ chứa hàm thuần (pure functions) cho mô hình vật lý, bộ giải ngược và chuyển đổi đơn vị. Tuyệt đối không truy cập `window`, `document` hay DOM.
  - `js/presets.js`: Dữ liệu stackup chuẩn (JLCPCB 4-layer) và các mục tiêu trở kháng chuẩn (50, 85, 90, 100 Ohm).
  - `js/svgRenderer.js`: Vẽ và cập nhật mặt cắt ngang SVG động bằng thao tác thuộc tính SVG (không phá hủy/tạo lại toàn bộ DOM khi kéo slider).
  - `js/chartRenderer.js`: Vẽ đồ thị độ nhạy trở kháng theo độ rộng dây `W` và dải dung sai +-10%.
  - `js/app.js`: Quản lý state, đồng bộ input/slider, lưu `localStorage` và xử lý xuất/copy thông số.
  - `tests/math.test.mjs`: Kiểm thử tự động các tính chất vật lý của `js/math.js` chạy bằng Node.js.

## Engineering & Data Standards
- **Single Source of Truth cho đơn vị:** Mọi biến state và phép tính bên trong `js/math.js` luôn dùng đơn vị chuẩn là `mm`. Việc chuyển đổi sang `mil` (`1 mil = 0.0254 mm`) chỉ diễn ra ở tầng hiển thị UI và nhãn SVG để tránh trôi số làm tròn.
- **An toàn số học:** Tuyệt đối không hiển thị `NaN`, `Infinity`, `undefined` hay giá trị âm trên UI. Tự động kẹp giá trị hợp lệ (clamping) và xử lý mượt khi người dùng đang gõ dở ô input.
- **Cảnh báo DFM đa cấp độ:**
  - **Error (Đỏ):** `W` hoặc `S` nhỏ hơn `3.5 mil` (`0.0889 mm`).
  - **Warning (Vàng):** Đồng 2oz (`T >= 0.070 mm`) nhưng `W` hoặc `S` nhỏ hơn `5 mil`; hoặc `W < T`; hoặc chế độ vi sai có `S < W`.

## UI & Visual Standards
- Phong cách **Dark Mode Engineering CAD**: nền tối độ tương phản cao, màu nhấn rõ ràng (đồng cam/vàng cho trace, xanh lá cho solder mask, xám kỹ thuật cho lưới và kích thước).
- Bắt buộc dùng font `monospace` kèm `font-variant-numeric: tabular-nums` cho toàn bộ số liệu kết quả, ô nhập và nhãn kích thước để không bị rung ngang khi kéo slider.
- Responsive tốt trên màn hình Desktop lẫn cửa sổ hẹp; giữ thao tác kéo slider mượt ở 60fps.

## Verification & Agent Workflow
1. **Plan-First bắt buộc:** Luôn viết `implementation_plan.md` trước (nêu rõ công thức vật lý sẽ cài đặt) và **dừng chờ người dùng duyệt** trước khi tạo hoặc sửa file code.
2. **Kiểm thử vật lý trước giao diện:** Sau khi viết xong `js/math.js`, chạy `node tests/math.test.mjs` để xác nhận toàn bộ test case vật lý đều PASS (đơn điệu, giới hạn tiệm cận vi sai, sai số giải ngược).
3. **Kiểm tra trực quan:** Chạy local HTTP server, mở bằng Browser Agent để rà soát: Console có đúng `0` lỗi (bao gồm lỗi CORS/MIME của ES6 module), kéo thử slider, chuyển đổi `mm`/`mil`, kiểm tra tính ngược và bật/tắt cảnh báo DFM.