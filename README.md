# tool-dang-bai

Threads Studio — bản Node.js (Express + Neon/Postgres) để soạn, duyệt và đăng bài lên 13 nền tảng.
Mã nguồn nằm trong [`src/`](src/README.md).

## Chạy nhanh

```bash
cd src
npm install
npm start
```

Mở http://127.0.0.1:5050.

- Database: Neon/Postgres nếu có `DATABASE_URL`; không có thì dùng SQLite local.
- Dữ liệu ảnh/video/token nền tảng: `data/` ở thư mục gốc repo.
- Caption mặc định: `02_Caption_tuyen_creator.md` ở thư mục gốc repo, hoặc đặt `THREADS_STUDIO_CAPTION_FILE`.
- Cấp quyền kênh: `cd src && node cli.js --auth <kênh>`.
- Chi tiết cài đặt, cấu hình 13 kênh và nhiều tài khoản: [src/README.md](src/README.md).

## License

MIT — xem [LICENSE](LICENSE).
