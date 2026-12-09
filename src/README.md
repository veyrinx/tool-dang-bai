# Threads Studio — bản Node.js (web nội bộ)

Bản viết lại backend bằng **Node.js**, chạy web trên máy hoặc trong mạng nội bộ, không cần Python.
Giao diện và toàn bộ API giữ nguyên như bản Flask (`tool/`). Database mặc định là **Postgres/Neon**
qua `DATABASE_URL`; có thể chuyển sang SQLite `data.db` bằng `THREADS_STUDIO_DB=sqlite`.

Ngoài Threads, Facebook Page, YouTube, TikTok, bản Node còn đăng được lên **Instagram**, **X (Twitter)**,
**LinkedIn**, **Pinterest**, **Telegram**, **Discord**, **Mastodon**, **Bluesky** và **webhook** tổng quát
(n8n/Make/Zapier) — tất cả qua API chính thức, 13 nền tảng.

- Server: Express 5
- Database: `pg` cho Neon/Postgres, `node-sqlite3-wasm` cho SQLite local
- Ảnh: `sharp` (tự xoay theo EXIF, thu nhỏ 1920px, đổi JPEG trước khi tải lên ImgBB/Litterbox)
- Upload: `multer`

## Cài đặt

Cần **Node.js 20 trở lên**.

```bash
cd node
npm install
npm start
```

Mở http://127.0.0.1:5050. Tool tự tạo bảng/cột còn thiếu khi kết nối database lần đầu.

Mặc định Node đọc/ghi trực tiếp **Neon/Postgres** nếu `.env` ở thư mục gốc repo có `DATABASE_URL`.
Không có `DATABASE_URL` (hoặc đặt `THREADS_STUDIO_DB=sqlite`) thì dùng SQLite tại `<repo>/data/data.db`.

Trên Windows có thể bấm đúp `Mo_Tool_Node.bat` ở thư mục gốc repo.

## Chạy trong mạng nội bộ (LAN)

```bash
npm start -- --host 0.0.0.0 --port 5050
```

Máy khác trong LAN mở `http://<IP-máy-chạy>:5050`. Lưu ý:

- Tool **không có đăng nhập**. Chỉ mở trong mạng nội bộ tin cậy, đừng forward cổng ra Internet.
- Mở firewall cho cổng đang dùng nếu máy khác không vào được.
- Token Threads nằm trong database (Neon/SQLite); token các nền tảng khác nằm trong thư mục dữ liệu.
  Không commit `.env` hoặc database lên git.

## Dữ liệu

Mặc định: **Neon/Postgres** nếu có `DATABASE_URL` trong `.env` (đặt ở thư mục gốc repo hoặc `node/.env`).
Không có thì dùng SQLite `<repo>/data/data.db`; ép SQLite bằng `THREADS_STUDIO_DB=sqlite`.

Ảnh, video, token file và log vẫn nằm trong thư mục dữ liệu local (`<repo>/data/`); chỉ bài viết,
tài khoản và cài đặt nằm trong database.

| Thư mục / file | Nội dung |
| --- | --- |
| `data.db` | bài viết, kênh đăng, tài khoản, số liệu |
| `kho_anh/`, `kho_video/` | kho ảnh và video |
| `token.txt` | token Threads (dòng bắt đầu bằng `#` bị bỏ qua) |
| `imgbb_key.txt` | key ImgBB để lưu ảnh tạm |
| `fb_page_id.txt`, `fb_token.txt` | Facebook Page |
| `ig_user_id.txt`, `ig_token.txt` | Instagram (có thể dùng chung `fb_token.txt`; IG user id tự dò nếu có Page ID) |
| `x_client_id.txt`, `x_client_secret.txt`, `x_token.json`, `x_max_chars.txt` | X (Twitter) |
| `linkedin_client_id.txt`, `linkedin_client_secret.txt`, `linkedin_token.json` | LinkedIn |
| `pinterest_client_id.txt`, `pinterest_client_secret.txt`, `pinterest_token.json`, `pinterest_board_id.txt` | Pinterest |
| `youtube_client_secret.json`, `youtube_token.json` | YouTube |
| `tiktok_client_key.txt`, `tiktok_client_secret.txt`, `tiktok_token.json` | TikTok |
| `telegram_bot_token.txt`, `telegram_chat_id.txt` | Telegram |
| `discord_webhook_url.txt` | Discord |
| `mastodon_instance.txt`, `mastodon_token.txt`, `mastodon_max_chars.txt`, `mastodon_visibility.txt` | Mastodon |
| `bluesky_handle.txt`, `bluesky_app_password.txt`, `bluesky_pds.txt` | Bluesky |
| `webhook_url.txt`, `webhook_secret.txt` | Webhook tổng quát |
| `run_log.txt` | log lịch tự đăng |

Đổi thư mục dữ liệu:

```bash
npm start -- --data-dir /duong/dan/data
# hoặc
THREADS_STUDIO_DATA_DIR=/duong/dan/data npm start
```

Muốn dùng chung dữ liệu với bản Python (dữ liệu đang nằm trong `tool/`):

```bash
npm start -- --data-dir ../tool
```

Chuyển dữ liệu cũ từ Postgres/Neon về `data.db` (đặt `DATABASE_URL` trong `.env` ở thư mục gốc repo).
Các lệnh này luôn dùng SQLite local, kể cả khi Node đang chạy trực tiếp bằng Neon:

```bash
npm run import:neon -- --dry-run   # xem trước số dòng
npm run import:neon               # chép khi data.db đang trống
npm run import:neon -- --force    # xoá dữ liệu cũ trong data.db rồi chép lại
```

Script chép bài viết, tài khoản, lịch sử đăng và cài đặt. Nếu database cũ không lưu token thì tài khoản
được tạo với token rỗng — mở web và nhập lại token trước khi bật tự đăng.

Đẩy dữ liệu từ `data.db` lên Neon (upsert theo id, không xoá dữ liệu chỉ có trên Neon):

```bash
npm run sync:neon -- --dry-run   # xem trước
npm run sync:neon               # đẩy bài mới/cập nhật bài trùng id
```

Script tự thêm cột `auto_slots` nếu Neon chưa có và giữ token đang có trên Neon khi token local để trống.
Khi Node đang dùng Neon trực tiếp thì không cần chạy `sync:neon` sau mỗi thao tác trên web.

## Cấp quyền / kết nối kênh

```bash
node cli.js --auth youtube
node cli.js --auth tiktok
node cli.js --auth x
node cli.js --auth linkedin
node cli.js --auth pinterest
node cli.js --auth instagram
node cli.js --auth telegram
node cli.js --auth discord
node cli.js --auth mastodon
node cli.js --auth bluesky
node cli.js --auth webhook

# Redirect URI không phải localhost:
node cli.js --auth tiktok --manual --redirect-uri https://.../callback
node cli.js --auth x --manual
node cli.js --auth linkedin --manual
node cli.js --auth pinterest --manual
```

| Nền tảng | Cần chuẩn bị trước | Ghi chú |
| --- | --- | --- |
| Threads | `token.txt` hoặc thêm tài khoản trong tab Tài khoản | |
| Facebook Page | `fb_page_id.txt`, `fb_token.txt` | Quyền `pages_manage_posts` (và `publish_video` nếu đăng video) |
| Instagram | `ig_token.txt` (token Meta/Facebook có `instagram_content_publish`) hoặc `fb_token.txt`, kèm `ig_user_id.txt` hoặc `fb_page_id.txt` | Dùng Facebook Login/Graph API; tài khoản Business/Creator phải liên kết Facebook Page. `--auth instagram` kiểm tra và tự dò IG user id |
| X (Twitter) | `x_client_id.txt` (+ `x_client_secret.txt` nếu app confidential) | OAuth 2.0 PKCE; scope `tweet.write`, `media.write`, `offline.access` |
| LinkedIn | `linkedin_client_id.txt`, `linkedin_client_secret.txt` | Scope `openid profile w_member_social`; đăng bài cá nhân |
| Pinterest | `pinterest_client_id.txt`, `pinterest_client_secret.txt` | `--auth pinterest` liệt kê board và lưu `pinterest_board_id.txt`; có thể dùng `--board-id <id>` |
| YouTube | `youtube_client_secret.json` (OAuth client Desktop) | Chỉ đăng video |
| TikTok | `tiktok_client_key.txt`, `tiktok_client_secret.txt` | Scope `video.upload`; video vào hộp thư nháp |
| Telegram | `telegram_bot_token.txt`, `telegram_chat_id.txt` | Bot phải ở trong nhóm/kênh; `--chat-id @kenh` nếu muốn chỉ định |
| Discord | `discord_webhook_url.txt` | Lấy webhook trong Channel Settings → Integrations |
| Mastodon | `mastodon_instance.txt`, `mastodon_token.txt` | Mặc định 500 ký tự, tự chia chuỗi; đổi bằng `mastodon_max_chars.txt` |
| Bluesky | `bluesky_handle.txt`, `bluesky_app_password.txt` | Dùng App Password, không dùng mật khẩu chính; mặc định 300 ký tự |
| Webhook | `webhook_url.txt`, tùy chọn `webhook_secret.txt` | Gửi JSON kèm chữ ký HMAC-SHA256 ở header `X-Threads-Studio-Signature` |

Cũng có thể nhập cấu hình ngay trong tab **Kênh** của giao diện: mỗi nền tảng có form riêng,
ô bí mật chỉ hiện trạng thái "đã lưu" (để trống nếu không đổi), nút **Xem thông tin đã lưu** hiện lại
token/mật khẩu đã lưu, nút **Xoá cấu hình** xoá các file của kênh đó. Token OAuth vẫn lấy bằng `--auth`
hoặc dán JSON ở ô nâng cao. Tab **Tài khoản** cũng có nút **Xem token** cho từng tài khoản Threads.
Thông tin đăng nhập chỉ nên xem trên máy tin cậy; API trạng thái vẫn che các giá trị này.

Mỗi nền tảng (trừ Threads) có thể lưu **nhiều tài khoản** ngay trong tab Kênh: mở **+ Thêm tài khoản**,
nhập nhãn và cấu hình, tick **Bật tài khoản này**. Khi soạn hoặc sửa bài, chọn tài khoản tương ứng ở
ô dưới **Nền tảng đăng**; để **Mặc định (file chung)** nếu dùng cấu hình file như cũ. Bài tự đăng
dùng tài khoản mặc định. Token OAuth của tài khoản riêng có thể dán vào ô JSON nâng cao; `--auth`
vẫn ghi vào file chung.

Port OAuth mặc định: YouTube `8765`, TikTok `8766`, X `8767`, LinkedIn `8768`, Pinterest `8769`.
Đổi bằng `--auth-port`; đăng ký đúng redirect URI `http://127.0.0.1:<port>/callback` trong app.

## Đăng nhiều nền tảng

- Chọn nhiều kênh trong mục **Nền tảng đăng** của bài; mỗi kênh có trạng thái cấu hình và nhãn cần ảnh/video.
- **X, Bluesky, Mastodon**: bài dài tự chia thành chuỗi reply (tối đa 10 phần).
- **Telegram, Discord**: tự chia nhiều tin nhắn (giới hạn 4096 / 2000 ký tự).
- **Instagram**: tối đa 2200 ký tự; cần ảnh hoặc video (video đăng Reels, nhiều ảnh đăng carousel).
- **LinkedIn**: tối đa 3000 ký tự; đăng kèm 1 ảnh.
- **Pinterest**: bắt buộc 1 ảnh; mô tả dài tự cắt còn 800 ký tự.
- **YouTube/TikTok**: bắt buộc video trong `kho_video/`.
- **Tự đăng**: mỗi tài khoản có danh sách **Kênh tự đăng** riêng (bỏ YouTube/TikTok vì cần video). Bài tự tạo sẽ đăng lên đúng các kênh đã chọn.

## Lịch tự đăng

`npm start` chạy sẵn lịch tự đăng trong tiến trình web, tự kiểm tra mỗi 5 phút
(tắt bằng `--no-scheduler`, đổi bằng `--scheduler-interval <phút>`). Vẫn có thể chạy riêng:

```bash
# Chạy một lần (dùng cho cron / Task Scheduler, giống post_scheduled.py)
npm run scheduler

# Chạy liên tục, tự kiểm tra mỗi 12 phút
npm run scheduler:loop
```

Mỗi tài khoản có thể đặt tối đa 6 **Khung giờ tự đăng** trong tab Tài khoản.
Mỗi khung chỉ đăng tối đa 1 bài/ngày (bài đã duyệt hoặc bài tự tạo), bỏ trống để dùng **Giờ vàng** như cũ.
Bài tự đăng lấy bài viết sẵn trước; khi một bài đã dùng đủ số lần hoặc chưa qua thời gian chờ thì tự ghép caption mới,
kèm 1–2 ảnh ngẫu nhiên trong kho ảnh.

Ví dụ cron kiểm tra mỗi 12 phút:

```cron
*/12 * * * * cd /duong/dan/tool-dang-bai-tu-dong/node && /usr/bin/node lib/scheduler.js >> /tmp/threads-studio.log 2>&1
```

Windows Task Scheduler: tạo task chạy `node.exe lib\scheduler.js` với "Start in" là thư mục `node`.
Hoặc bấm đúp `Chay_Lich_Node.bat` ở thư mục gốc repo để chạy chế độ `--loop`.

## Tùy chọn dòng lệnh

```text
node cli.js [tùy chọn]

--port <số>           Cổng web (mặc định 5050)
--host <địa chỉ>      Địa chỉ bind (mặc định 127.0.0.1; LAN dùng 0.0.0.0)
--data-dir <path>     Thư mục dữ liệu (mặc định <repo>/data)
--auth <kênh>         youtube, tiktok, x, linkedin, pinterest, instagram,
                      telegram, discord, mastodon, bluesky, webhook
--auth-port <số>      Cổng callback OAuth (8765–8769, xem bảng trên)
--client-secret <f>   File OAuth client JSON của YouTube
--redirect-uri <url>  Redirect URI đã đăng ký (TikTok/X/LinkedIn/Pinterest)
--board-id <id>       Pinterest: chọn board, bỏ qua bước chọn
--chat-id <id>        Telegram: chat ID hoặc @username kênh
--manual              Dán URL callback thủ công khi cấp quyền
--no-scheduler        Không chạy lịch tự đăng kèm web
--scheduler-interval <phút>  Khoảng cách kiểm tra lịch (mặc định 5)
--no-browser          Không tự mở trình duyệt
```

## Biến môi trường

| Biến | Ý nghĩa |
| --- | --- |
| `HOST` | Địa chỉ bind, mặc định `127.0.0.1` |
| `PORT` | Cổng web, mặc định `5050` |
| `DATABASE_URL` | Chuỗi kết nối Postgres/Neon; có biến này thì Node dùng Neon trực tiếp |
| `THREADS_STUDIO_DB` | `sqlite` để buộc dùng SQLite local thay vì Neon |
| `THREADS_STUDIO_DB_TIMEOUT_MS` | Thời gian chờ một truy vấn Neon, mặc định `120000` ms |
| `THREADS_STUDIO_DATA_DIR` | Thư mục dữ liệu (ảnh, video, token file, log) |
| `THREADS_STUDIO_CAPTION_FILE` | Đường dẫn `02_Caption_tuyen_creator.md` |
| `MAX_UPLOAD_MB` | Giới hạn upload, mặc định 4096 MB |
| `YOUTUBE_PRIVACY` | `public` (mặc định), `unlisted`, `private` |
| `YOUTUBE_CATEGORY_ID` | Category YouTube, mặc định `22` |
| `FB_GRAPH_VERSION` | Graph API version, mặc định `v27.0` |
| `FB_PAGE_ID`, `FB_TOKEN` | Thay cho file Facebook |
| `IG_USER_ID`, `IG_TOKEN` | Thay cho file Instagram |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_ACCESS_TOKEN`, `X_REFRESH_TOKEN`, `X_MAX_CHARS` | Thay cho file X |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_ACCESS_TOKEN`, `LINKEDIN_VERSION` | Thay cho file LinkedIn; version mặc định `202611` |
| `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET`, `PINTEREST_ACCESS_TOKEN`, `PINTEREST_BOARD_ID` | Thay cho file Pinterest |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Thay cho file TikTok |
| `TIKTOK_SCOPE` | Scope TikTok, mặc định `user.info.basic,video.upload` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Thay cho file Telegram |
| `DISCORD_WEBHOOK_URL` | Thay cho file Discord |
| `MASTODON_INSTANCE`, `MASTODON_TOKEN`, `MASTODON_MAX_CHARS`, `MASTODON_VISIBILITY` | Thay cho file Mastodon |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`, `BLUESKY_PDS` | Thay cho file Bluesky; PDS mặc định `https://bsky.social` |
| `WEBHOOK_URL`, `WEBHOOK_SECRET` | Thay cho file webhook |
| `LITTERBOX_URL`, `IMGBB_API` | Đổi dịch vụ lưu ảnh/video tạm (dùng khi test) |
| `THREADS_API_BASE` | Đổi Threads Graph API base, mặc định `https://graph.threads.net/v1.0` (dùng khi test mock) |
| `THREADS_WAIT_MS`, `THREADS_POLL_MS` | Thời gian chờ container Threads xử lý, mặc định `3000` / `5000` ms (test đặt `0` / `10`) |
| `THREADS_BANK_MAX_USES` | Số lần tối đa dùng lại một bài viết sẵn, mặc định `3` |
| `THREADS_BANK_COOLDOWN_DAYS` | Số ngày chờ trước khi dùng lại bài viết sẵn, mặc định `3` |
| `GRAPH_BASE`, `X_API_BASE`, `LINKEDIN_API_BASE`, `PINTEREST_API_BASE`, `TELEGRAM_API_BASE`, `TIKTOK_API_BASE` | Đổi API base (dùng khi test mock) |

## Kiểm thử

```bash
npm test
```

Sau khi sửa `02_Caption_tuyen_creator.md`, chạy `npm run sync:bank` để cập nhật bản nhúng dùng khi deploy thiếu file gốc. Khi chạy trên Vercel (`VERCEL=1`), `/api/secrets` bị chặn để không lộ token trên bản công khai.

Test dùng mock HTTP server, không gọi Internet và không cần token thật:

- `test/platforms.test.js`: registry 13 nền tảng, điều kiện ảnh/video/giới hạn ký tự và luồng đăng
  Facebook, X, LinkedIn, Pinterest, Telegram, Discord, Mastodon, Bluesky, webhook.
- `test/core.test.js`: luật caption, chuẩn hoá viết tắt/câu kêu gọi, giờ đăng và ngày nghỉ, tài khoản,
  giới hạn đăng, sinh caption mọi công thức, đăng Threads (chữ, ảnh, album, chuỗi bài, bình luận đầu,
  thẻ chủ đề bị từ chối), đăng nhiều kênh có thử lại, số liệu và tự học công thức.
- `test/api.test.js`: API HTTP của server — trạng thái, tài khoản, cài đặt, sinh/kiểm tra caption,
  upload và xoá ảnh/video, tạo/duyệt/đăng/xoá bài, cập nhật số liệu, cấu hình kênh và nhiều tài khoản kênh.

## API

Giữ nguyên 100% endpoint của bản Flask: `/api/state`, `/api/posts`, `/api/accounts`,
`/api/settings`, `/api/generate`, `/api/bank`, `/api/check`, `/api/images`, `/api/videos`,
`/api/platforms`, `/api/metrics`... Giao diện trong `public/index.html` dùng đúng các API này.

## Khác biệt so với bản Python

- Dữ liệu mặc định ở `<repo>/data` (ảnh/video/token nền tảng); database mặc định là Neon/Postgres nếu có `DATABASE_URL`.
- Ảnh được xử lý bằng `sharp` thay vì Pillow.
- Scheduler chạy bằng `node lib/scheduler.js` (một lần) hoặc `--loop` (liên tục), hoặc tự chạy kèm web.
- OAuth chạy qua `node cli.js --auth ...` thay vì `python yt_auth.py` / `python tiktok_auth.py`.
- Bản Node đăng thêm Instagram, X, LinkedIn, Pinterest, Telegram, Discord, Mastodon, Bluesky và webhook; bản Python chỉ có Threads/Facebook/YouTube/TikTok.
- Schema SQLite tương thích `data.db` của bản Python, có thêm các cột (`account_id`, `targets`, `video`, `thread_parts`, `spoiler`, `auto_targets`, `auto_slots`).

## Lỗi thường gặp

- **Cổng đang dùng**: tool tự mở trình duyệt tới cổng đó và thoát; đổi cổng bằng `--port`.
- **`sharp` cài lỗi**: kiểm tra Node 20+ và chạy lại `npm install`. Trên Linux thiếu build tool thì
  `sharp` vẫn thường dùng bản prebuilt; nếu không, cài `libvips` theo hướng dẫn của sharp.
- **Không thấy dữ liệu cũ**: kiểm tra đang trỏ đúng `--data-dir`; bản Python mặc định dùng `tool/`.
