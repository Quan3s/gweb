# gweb

Google account checker — Playwright only, standalone. Không dùng IMAP, không phụ thuộc `gcheck`.

Gồm 2 phần:

- `checker.py` — checker CLI, login web thật bằng Chromium.
- `server.py` + `static/` — web UI local: paste acc, bấm Start, xem kết quả realtime, tải file.

## Chạy

```bash
cd ~/gweb
./run.sh
```

Lần đầu `run.sh` tự tạo venv, cài `playwright` + `flask`, tải Chromium. Sau đó mở:

```
http://127.0.0.1:8077
```

Máy không có display thì `run.sh` tự chạy qua Xvfb. Muốn xem cửa sổ Chromium thật thì chạy trên máy có desktop, hoặc gắn VNC vào display.

Đổi port/host:

```bash
GWEB_PORT=9000 ./run.sh
GWEB_HOST=0.0.0.0 ./run.sh   # cẩn thận: ai vào được máy là dùng được
```

## UI

1. Paste accounts vào ô trái — mỗi dòng `email|password`, `email:password` hoặc tab.
2. Paste proxy nếu có (http/socks5/socks4, auth cũng được).
3. Chọn option:
   - **Headless** — không hiện cửa sổ.
   - **Manual 2FA** — gặp 2FA thì dừng chờ bạn nhập mã trên cửa sổ browser.
   - **Human typing** — gõ phím có delay như người.
   - **Screenshots** — lưu ảnh cho case lỗi.
   - **delay min/max** — giãn cách giữa các acc (giây).
   - **limit** — chỉ check N acc đầu.
4. Bấm **Start check**. Bảng kết quả, chips đếm status, progress bar cập nhật realtime qua SSE.
5. Xong thì tải `report.csv`, `summary.txt` hoặc từng file theo status ở góc phải.

Job chạy nền trên server. Bấm **Stop** để kill cả cây process (Chromium + Xvfb con).

## Status

| Status | Nghĩa |
|---|---|
| `valid` | login thành công — acc sống, password đúng |
| `2fa` | password đúng, acc bật 2FA |
| `invalid` | acc tồn tại nhưng sai password |
| `not_found` | email không tồn tại — acc fake |
| `disabled` | acc bị Google ban |
| `locked` | captcha / rate-limit — đổi IP rồi chạy lại |
| `blocked` | Google chặn browser — thử proxy khác |
| `unknown` | lỗi khác, xem detail/screenshot |

## Output

Mỗi job một thư mục:

```
runs/<job-id>/
  accounts.txt
  proxies.txt        (nếu có)
  out/
    report.csv
    summary.txt
    valid.txt
    valid_2fa.txt
    invalid.txt
    not_found.txt
    disabled.txt
    locked.txt
    blocked.txt
    unknown.txt
    screens/         (nếu bật --screens)
```

Job lưu trong RAM của server; restart server thì job cũ không hiện trên UI nhưng file vẫn còn trong `runs/`.

## CLI

`checker.py` dùng độc lập được:

```bash
.venv/bin/python checker.py -f accounts.txt -o out
.venv/bin/python checker.py -f accounts.txt -o out --headless
.venv/bin/python checker.py -f accounts.txt -o out --manual --manual-wait 180
.venv/bin/python checker.py -f accounts.txt -o out -p proxies.txt --screens
```

Không có display:

```bash
xvfb-run -a -s "-screen 0 1400x900x24" .venv/bin/python checker.py -f accounts.txt -o out
```

## Lưu ý thực tế

- Mỗi acc chạy trong browser context sạch (không cookie) — giống incognito.
- Chạy 1 job/lúc là đủ. Quá nhanh từ 1 IP sẽ ăn `blocked` / `locked`.
- `blocked` = "This browser or app may not be secure" — Google nghi automation/IP. Đổi proxy, giảm tốc.
- Acc 2FA muốn check tự động thì cần mã; dùng `--manual` và nhập tay, hoặc bỏ qua.
- `valid_2fa.txt` vẫn là acc sống — password đã đúng.

## Docker

```bash
docker build -t gweb .
docker run --rm -p 8077:8077 -e PORT=8077 gweb
```

Mở `http://127.0.0.1:8077`. Image dựa trên `mcr.microsoft.com/playwright/python`, đã có Chromium + Xvfb nên headed mode vẫn chạy được (trong display ảo).

## Railway

Repo đã có `Dockerfile` và `railway.toml`. Deploy:

1. Push repo lên GitHub.
2. Railway → **New Project → Deploy from GitHub repo** → chọn `gweb`.
3. Railway tự build Dockerfile và cấp biến `PORT`; server đọc `PORT` sẵn.
4. Healthcheck dùng `/`.

Lưu ý khi chạy trên Railway:

- Container không có màn hình — headed mode chạy trong Xvfb, không nhìn thấy được. Muốn xem browser thì dùng `--headless` hoặc chạy local.
- `runs/` nằm trong container, mất khi redeploy/restart. Muốn giữ thì gắn Railway Volume vào `/app/runs`.
- UI không có auth. Ai có URL là dùng được — nếu deploy public thì nên thêm basic auth hoặc để repo/ service private.

