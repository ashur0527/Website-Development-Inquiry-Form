# 網站設計諮詢表

客戶填寫的靜態網站，使用 Google Apps Script 將答案寫入 Google 試算表。可直接部署到 Vercel，無需安裝套件或執行建置。

## 商家諮詢表更新

2026-12-11 LINE 欄位接受完整 LINE 連結，以及含或不含開頭 `@` 的 LINE ID，官方與私人帳號皆可。帳號可使用英文字母、數字、半形句點、底線及連字號；前後空白自動去除，開頭 `@` 保留。Facebook、Instagram 仍須提供對應平台完整網址。資料沿用既有「參考與補充」欄保存，不需重新部署 Apps Script。

2026-12-01 在「品牌素材使用授權」下方新增選填的「品牌素材雲端連結」，提醒客戶將照片、影片與 Logo 整理至 Google 雲端硬碟，分享權限設為「知道連結的任何人／檢視者」。共十一項問題；店家地址與偏好的整體色調改為必填，網站風格仍為選填、最多兩項。素材連結隨地址與社群答案存入「參考與補充」欄，不需重新部署 Apps Script。

2026-11-08 新增「店家地址」及「商家社群平台連結」兩項選填問題，合計十項。社群選「有」時至少提供一個 LINE、Facebook 或 Instagram 的完整網址，各平台欄位分別標示。地址及社群答案以平台名稱整理至試算表既有的「參考與補充」欄，沿用 consultation-20261029-1 接收程式，無需重新部署 Google Apps Script。較長的資料優先完整保存新答案，原有網站、介紹及服務答案保存在各自欄位。

2026-10-28 更新為八項商家諮詢問題，沿用既有版面與背景素材。新增網站狀態、現有網址、素材授權、商家介紹及服務介紹，並保留聯絡資訊、風格與色調。素材授權須明確選擇，同意或不同意均可送出。

Google 接收端依照表頭辨識諮詢分頁，不需要設定分頁 ID 或名稱。程式會保留原有客戶資料，將提交編號移至內部記錄並移除可見編號欄，五個新增問題接在原有八個資料欄位後方。新版答案亦附於舊版備註欄，方便 Google 端尚未更新時接收；欄位調整仍需另行更新 Apps Script 部署，詳見 GOOGLE-SHEETS-SETUP.md。

## 原始程式保存

2026-10-14 打包時，現有 13 項本機測試通過。網站、圖片、Google 接收程式、測試及原有設定皆保持原樣，只新增 Vercel 部署設定及本說明。

- 原始快照：backups/source-snapshot-20261014.zip
- 逐檔 SHA-256：backups/source-snapshot-20261014.sha256.json
- ZIP SHA-256：45f4ee4cc5651f10fe0fc4878881298c3bc3597bde92aca80cca0e6cfeb35458

ZIP 內的 9 個檔案已逐一核對，與打包時的內容一致。包含原有 .openai/hosting.json 作為歷史紀錄，Vercel 不使用該設定。

## Vercel 部署

1. 在 Vercel 選 Add New Project，匯入這份 GitHub 儲存庫。
2. Root Directory 使用儲存庫根目錄，不要改成 dist。
3. Framework Preset 為 Other；建置及安裝命令留空，Output Directory 為 dist。根目錄 vercel.json 已設定這些項目。
4. 按 Deploy，完成後使用 Vercel 提供的正式網址。
5. 從無痕視窗確認客戶可以開啟正式網址。如要求登入，請在 Vercel 專案設定檢查正式環境的 Deployment Protection。

程式不需要環境變數。Google 接收網址保存在 dist/config.js，2026-10-29 已更新為重新部署的網址，版本為 consultation-20261029-1。Vercel 需部署包含這項修改的 GitHub 版本，才會使用新網址。

Vercel 僅發布 dist 內的網站檔案；ZIP 備份、測試及 Google 接收程式不會成為網站公開頁面。

## 驗證

```powershell
node --test integration.test.cjs
```

可以直接在瀏覽器開啟 dist/index.html 預覽。Google 接收程式需另外在 Apps Script 部署，詳見 GOOGLE-SHEETS-SETUP.md。

2026-10-29 新接收網址已完成三種尺寸的真實瀏覽器送出與 14 項正式接收端檢查，本機 34 項測試亦通過。測試紀錄及正式站發佈範圍見 DEPLOYMENT-VERIFICATION-20261029.md。

本機程式快照不代表 Google 帳號中的已部署程式副本；此備份未重新寫入試算表或修改 Google 部署。

官方設定說明：https://vercel.com/docs/project-configuration/vercel-json
