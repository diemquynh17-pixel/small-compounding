# Bàn giao cho Claude: Small Compounding và vault Quinn's Board

File này tóm tắt những gì đã làm trong phiên cloud trước, để một phiên Claude chạy trên Mac (trong thư mục vault **Quinn's Board**) làm tiếp được ngay. Đọc hết trước khi sửa gì.

## Người dùng
- Viết và trả lời bằng **tiếng Việt**. Người dùng mới học lập trình: giải thích từng bước, dễ hiểu; nói rõ kết quả mong đợi, người dùng cần làm gì, Claude làm gì. Thiếu thông tin thì hỏi lại.
- Với tính năng chưa quen: **tìm dự án mã nguồn mở trên GitHub trước**, so sánh cách làm, rồi mới bắt tay làm.
- Máy: Mac **Ventura 13.7.8** (Safari không có "Add to Dock"), iPhone. Obsidian: vault **Quinn's Board**.

## App Small Compounding
- Repo: https://github.com/diemquynh17-pixel/small-compounding (nhánh `main`, đẩy lên là GitHub Pages tự cập nhật)
- App đang chạy: https://diemquynh17-pixel.github.io/small-compounding/
- Là một PWA, chỉ có HTML/CSS/JS thuần, không có bước build: `index.html` (toàn bộ app), `sw.js` (bộ nhớ đệm offline), `icons.js` (Tabler Icons), `fonts/` (Be Vietnam Pro, Newsreader), `obsidian-plugin/`.
- **Mỗi lần sửa app: tăng `CACHE` trong `sw.js`** (hiện là `sc-v14`), nếu không điện thoại sẽ giữ bản cũ.
- Chức năng: Hôm nay (Daily check thói quen, việc hôm nay, nhắc nhở, ghi nhanh), Việc trong tuần, Ghi chú (#tag), Sách, Tổng kết tuần (so sánh với tuần trước, biểu đồ "Lãi kép"), két Mật khẩu (AES-256-GCM, PBKDF2 600k), Cài đặt.
- Giao diện theo **taste-skill** (github.com/Leonxlnx/taste-skill), style *editorial-greeting*: màu xanh lá `#2f7a55` đặt trên dữ liệu và một nút chính; không emoji; panel một tông, không bóng đổ; có chế độ tối.

### Dữ liệu (localStorage `small-compounding.v1`)
`{ v, habits[{id,name,target}], habitsU, logs{ 'YYYY-MM-DD': { habitId: {done, min, u} } }, tasks[{id,title,date,done,doneAt,min,created,u, sid?,kind?,note?}], series[{id,title,status:'active'|'done',created,doneAt,notes,nh,ord,col,u}], notes[{id,text,created,pinned,u, sid?,used?}], readings[...], reminders[...], vault{salt,iter,iv,ct,u}, del{ id: thờiĐiểmXóa } }`
- Mọi thay đổi phải đặt `u = Date.now()`; xóa thì ghi `del[id]`. Khi gộp dữ liệu, bản ghi có `u` lớn hơn thắng; mục bị xóa có `del[id] >= u` thì bỏ.

### Dự án (series)
- `series` là bộ sưu tập riêng (khác `S.projects`, chỉ là danh sách tên phân loại cho video). Bước của dự án là `tasks` có `sid` = id dự án; `kind` là `'single'` (việc đơn) hoặc `'step'`. Bước chưa xếp ngày có `date: ''` nên mọi bộ lọc quá hạn/dời việc phải kiểm tra `x.date &&`.
- Luồng: nhập hoặc tick việc chưa có `kind` -> hộp hỏi Việc đơn/Dự án (`askKind`); tick bước -> hộp hỏi bước tiếp theo (`nextDlg`).
- Plugin: `syncSeries` ghi một chiều note dự án `Projects/<tên>/<tên>.md` và TaskNote cho từng bước (`TaskNotes/Tasks`, cấu hình được); chỉ cập nhật trường chưa bị người dùng sửa (`seriesFiles`, `stepFiles` trong data.json). Daily note có tiền tố link dự án, plugin bỏ tiền tố khi đọc lại. **Chưa thử trên Obsidian thật**, mới thử với vault giả lập.

### Đồng bộ (GitHub Gist)
- Gist bí mật chứa file `small-compounding.sync.json` = `{app, v:1, salt, iter:310000, iv, ct, at}`. `ct` là toàn bộ dữ liệu, mã hóa AES-GCM bằng khóa PBKDF2-SHA256 sinh từ mật khẩu đồng bộ (dạng Unicode NFC; khi mở thì thử cả NFC, NFD và bản bỏ dấu cách thừa).
- **Mã kết nối** = `SC1.` + base64(JSON `{t: token, p: mật khẩu, g: gistId}`). Đây là **bí mật**: không bao giờ in ra, ghi vào note hay commit.
- Token và cài đặt đồng bộ lưu ở localStorage `sc.sync`, không nằm trong file sao lưu.
- Lỗi đã sửa (đừng để tái phát): hàm `canon()` trước đây chỉ so khóa ở tầng ngoài, nên việc tích ✓ không được đồng bộ. Giờ dùng `stable()` để so sâu ở mọi tầng.

## Plugin Obsidian: `obsidian-plugin/small-compounding-sync/` (main.js, manifest.json)
- Đồng bộ hai chiều **Việc hôm nay** của app với **Daily note hôm nay**. Đường dẫn note lấy từ plugin lõi Daily notes; với vault này là `Daily/YYYY-MM-DD.md`.
- Chỉ ghi giữa `%% small-compounding:start %%` và `%% small-compounding:end %%`. Lần đầu, khối được đặt ở cuối mục `## Việc hôm nay`. Mỗi dòng có dạng `- [ ] tiêu đề %%sc:<id>%%`.
- Một dòng chỉ được coi là người dùng sửa trong Obsidian khi nó khác với lần plugin ghi trước (`lastWritten`). Ngoài trường hợp đó, app thắng.
- Cài đặt plugin lưu ở `.obsidian/plugins/small-compounding-sync/data.json` (có token, **không chia sẻ, không commit**).
- **Chưa được thử trên Obsidian thật**, mới chạy trên Obsidian giả lập. Việc cần làm đầu tiên là cài vào vault và kiểm tra cùng người dùng.

### Cài plugin vào vault (làm từ thư mục gốc của vault)
```bash
mkdir -p ".obsidian/plugins/small-compounding-sync"
curl -fsSL -o ".obsidian/plugins/small-compounding-sync/main.js" https://raw.githubusercontent.com/diemquynh17-pixel/small-compounding/main/obsidian-plugin/small-compounding-sync/main.js
curl -fsSL -o ".obsidian/plugins/small-compounding-sync/manifest.json" https://raw.githubusercontent.com/diemquynh17-pixel/small-compounding/main/obsidian-plugin/small-compounding-sync/manifest.json
```
Sau đó người dùng làm trong Obsidian: Settings → Community plugins → bật Community plugins → ↻ → bật **Small Compounding Sync** → ⚙️ → dán mã kết nối (trong app: Cài đặt → Sao chép mã kết nối). Đừng tự sửa `community-plugins.json` khi Obsidian đang mở; để người dùng bật trong giao diện.

## Vault Quinn's Board (đã thấy qua ảnh chụp)
- Thư mục: `Claude/`, `Daily/` (Daily note `2026-10-31` có properties `type: daily`, `date`, `tags: daily`…), `Projects/`, `TaskNotes/`, `Templates/`; file `CLAUDE`, `Hướng dẫn sử dụng`, `Insights Desk`, `My Board` (Base), `Welcome`.
- Dùng plugin **TaskNotes**. Daily note có mục "Việc hôm nay" liệt kê task của TaskNotes ("Scheduled: Today").
- Vault đã có file **CLAUDE** riêng của người dùng: đọc và tôn trọng file đó, không ghi đè.
- Chưa biết vault đồng bộ sang iPhone bằng iCloud hay Obsidian Sync. Cần hỏi người dùng (để plugin chạy được trên iPhone).

## Việc còn mở / ý tưởng
1. Cài và thử plugin trên Obsidian thật; sửa nếu khối việc đặt sai chỗ.
2. Có thể nối với TaskNotes: tạo TaskNote cho từng việc thay vì checkbox. Cần đọc định dạng TaskNotes trong vault trước và hỏi người dùng.
3. Kiểm tra iPhone đã đồng bộ được chưa (đã thêm mã kết nối và chức năng tự tìm đúng gist).
4. Mọi thay đổi app: thử bằng Playwright (giả lập api.github.com), tăng `CACHE` trong `sw.js`, commit vào repo `small-compounding`, không đưa bí mật vào commit.

## Ghi chú dự án dạng rich text
- `richtext.js` (global `RTX`): sanitizer allowlist, `toMarkdown` (HTML → Markdown Obsidian), `viewHtml`, `createEditor` (thanh công cụ + bảng + ảnh) dựa trên Squire 2.4.11 (MIT) trong `vendor/squire.js`.
- `series[].nh` = HTML đã làm sạch (nguồn chính, ảnh nhúng base64 nén JPEG); `series[].notes` = Markdown suy ra, ghi cùng lúc trong `saveRT`.
- Plugin: `extractImages(nh)` ghi ảnh thành `sc-<id>.<ext>` vào `attachFolder` (`imgFiles` lưu bản ghi). Markdown dùng `![[sc-id.jpg|width]]`.
- Chưa thử trên iOS Safari thật và Obsidian thật (chỉ Chromium + vault giả).

## Giao diện tab Dự án (sc-v13)
- Danh sách thẻ (`seriesCard`) + trang chi tiết (`seriesDetail`, biến `PV` = id dự án đang mở, lưu `sc.pv`). `series[].ord` = thứ tự (nhỏ lên trước, thiếu ord xuống cuối), `series[].col` = màu hex.
- Kéo thả bằng SortableJS 1.15.7 (MIT, `vendor/sortable.min.js`, `forceFallback:true` để chạy tốt trên iOS), `initSort()` gọi sau mỗi `render()`.

## Ghi chú nhỏ trong dự án (sc-v14)
- **Ghi chú của bước**: `tasks[].note` (chữ thường, link tự bấm được qua `linkify`). Sửa bằng nút ghi chú trên mỗi bước (`stepNoteDlg`); khi tick bước, hộp `nextDlg(sid, date, canFinish, doneId)` có ô `#stepNoteIn`, được lưu trong sự kiện `close` của hộp thoại (`flushStepNote`) dù đóng bằng cách nào.
- **Ý tưởng dự án**: là mục trong `S.notes` có `sid` = id dự án (đồng bộ từng mục nhờ `u` riêng). `used` = id bước khi bấm "Thành bước" (dòng đầu thành tên bước, các dòng sau thành `note` của bước). Xóa dự án thì bỏ `sid`, ý tưởng thành ghi chú thường.
- Khung Ghi chú của dự án có 3 tab (`NTAB`, lưu `sc.ntab`): Tổng quan (rich text cũ) | Ý tưởng | Nhật ký (bước đã xong + ghi chú, mới nhất trên).
- Tab Ghi chú chung: ý tưởng hiện dạng gọn (`ideaCard`), bấm mới mở đầy đủ; có bộ lọc "Ý tưởng dự án" (`noteProj`) và ô chọn gắn ghi chú mới vào dự án.
- Plugin: ghi chú bước nằm giữa `%% small-compounding:step-note:start/end %%` trong TaskNote; ý tưởng nằm giữa `%% small-compounding:ideas:start/end %%` trong note dự án (mục `## Ý tưởng`).
