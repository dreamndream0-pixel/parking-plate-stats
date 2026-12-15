# 停車進出統計

用手機拍車牌 → 上傳 → AI（Claude）辨識車牌 → 依照片的拍攝時間配對出每台車的進場和出場時間，算出進出車次、目前在場數量和停留時間。

## 啟動

需要 Node.js 22.13 以上。

```bash
npm install
copy .env.example .env      # 填入 ANTHROPIC_API_KEY
npm start                   # http://localhost:3000
```

不想花 AI 費用、只想試流程：`npm run mock`（車牌改從檔名讀，例如 `ABC-1234.jpg`）。

手機要連得到這台電腦：同一個 Wi-Fi 下用 `http://電腦IP:3000`。
**注意：手機瀏覽器只有在 https 或 localhost 下才會直接開相機**；用區網 IP 時「拍照」按鈕仍可用（會跳出系統相機），但要長期給現場人員用，建議部署到有 https 的主機（如 Render）。

## 使用方式

1. **拍照上傳**：車子進來按綠色「進場」、離開按橙色「出場」直接拍照；或用「相簿・進場」「相簿・出場」一次選多張。
2. **時間**：網站內拍照用當下時間，並印在照片右下角；相簿照片用照片裡的拍攝時間（EXIF，支援 iPhone HEIC），讀不到時會警告。可在「照片紀錄」手動修正。
3. **統計**：選日期範圍，看進場數、出場數、目前在場、平均停留、每小時進出圖、每台車的配對紀錄；可匯出 CSV 用 Excel 開。
4. **照片紀錄**：AI 認錯的車牌直接改，統計會自動重算。信心低的會標「請確認」。
5. **手動出場**：在「統計 → 還在場內」按車牌旁的「手動出場」，確認場地、車牌、出場時間，可填寫備註；儲存後統計立即更新，並可按「復原」。補登會保留原本進場資料，新增一筆沒有照片的出場紀錄；時間不得早於最後拍到該車的時間。

## 運作方式

- 每張照片存成一筆「事件」（車牌、方向、拍攝時間、照片）。
- 統計時把同一車牌的事件依時間排序、兩兩配對成停車紀錄，所以照片不照順序上傳、事後改車牌都沒關係。
- 漏拍會顯示「缺出場紀錄」或「缺進場紀錄」。
- 資料存在 `data/parking.db`（SQLite），照片存在 `data/photos/日期/`。備份就是複製整個 `data` 資料夾。

## 上線（Render + Supabase）

- 網站跑在 Render（免費方案，閒置 15 分鐘會休眠，下次打開要等約 1 分鐘）。push 到 GitHub `main` 會自動重新部署。
- 資料（停車紀錄和照片）存在 Supabase 專案 `parking-plate-stats`（免費額度 500MB 資料庫，約可存數千張照片）。資料表定義在 [supabase/schema.sql](supabase/schema.sql)。
- Supabase 免費專案一週沒人使用會被暫停，要到 Supabase 後台按 Restore 恢復（資料不會不見）。
- Render 上要設的環境變數：`ANTHROPIC_API_KEY`、`APP_PASSWORD`、`SUPABASE_URL`、`SUPABASE_KEY`、`SUPABASE_APP_SECRET`。

## 自動加月租名單（altob）

`scripts/monthly-sync.mjs` 每 15 分鐘查一次立元新進的車在 CAR IN（altob）線上繳費要繳多少：還在場內、進場超過 15 分鐘、還不在月租名單的車，應繳金額是 0 的就加進月租名單。

- 跟 parkboss 一樣在這台電腦用 Windows 排程跑（Render 免費方案會休眠，不能自己定時跑）：工作排程器新增工作，觸發程序「每 15 分鐘重複」，動作執行 `wscript.exe`，引數填 `scripts\monthly-sync.vbs` 的完整路徑。
- 紀錄在 `data\monthly-sync.log`，查過的車記在 `data\monthly-sync-checked.json`（同一台車同一次進場只查一次，查不到最多再試 3 次）。
- 要加別的場地：在 `lib/lots.js` 那個場地加上 `altob: { siteId: '…' }`。

## 設定（.env）

| 變數 | 說明 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API 金鑰（必填） |
| `PORT` | 埠號，預設 3000 |
| `APP_PASSWORD` | 設了之後要輸入密碼才能使用 |
| `SUPABASE_URL` / `SUPABASE_KEY` / `SUPABASE_APP_SECRET` | 設了就把資料存 Supabase；不設就存本機 `data/` |

AI 先用 `claude-haiku-5-5` 辨識，信心度低於 0.8 或格式不對時改用 `claude-sonnet-5-5` 再看一次（effort: low）。照片上傳前縮到長邊 1280px。
