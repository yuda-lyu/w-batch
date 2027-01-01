# 狀態(現況)

本檔記當前已開發功能之最新狀態:各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本.只記現況,不寫過程(過程見 `sgud/exp/experience.md`).更新:2027-01-01.

- 套件:`w-batch`(批次執行外部程式並依設定記錄成功/失敗 log,可以 sea 編譯為 `wbat.exe`);`package.json` 版本 1.0.100,wsemi `^1.9.135`;下列標「晚於 1.0.100」者尚在其後之版本.

## 功能與規則對照

| 功能 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|
| 依設定檔批次執行並寫 log 至 `logFd` | R1(範例與測試之列舉層數) | `test/WBatch.test.mjs`(經 `bin/wbat.exe`)、`test/unit-WBatch.test.mjs`(直測 `src/`) | 已套(R1 之 2 處皆 `{ levelLimit: 1 }`;`src/` 執行碼 0 處) |
| 寫 log 失敗與工作結果分開,Promise 必落定 | R2 | `test/unit-WBatch.test.mjs` | 已套(`fsCreateFile`＋`logMsg` 兜底;失敗以 `console.error` 回報,不改回傳值;error log 記錯誤之文字) |
| `settings.logFd` 入口檢測(給了而寫不出 log 即拒,先於任何工作;`logFd` 與設定檔路徑之連結以所指判定) | R3 | `test/unit-WBatch.test.mjs` | 已套(以 wsemi `fsChkFileTarget` 判定) |
| 設定每次呼叫各自持有(模組級可變狀態只有 log 序號之起點) | R4 | `test/unit-WBatch.test.mjs` | 已套 |
| 設定檔內容與行內設定走同一型別檢測(非空陣列,無效形狀同一固定訊息) | R5 | `test/unit-WBatch.test.mjs`、`test/api-cli.test.mjs` | 已套(元素層級之無效仍記 `invalid prog`) |
| log 檔不覆蓋既有檔案(同名加序號 `_2`…`_1000`) | R6 | `test/unit-WBatch.test.mjs` | 已套 |
| 命令列離開碼(批次未能完成為 1) | R7 | `test/api-cli.test.mjs` | 已套(`src/`;exe 待建置) |
| 工作項之執行(`args`、`codeCmd`、`timeout`、無法啟動之說明) | R8 | `test/unit-WBatch.test.mjs` | 已套;標準輸入於啟動後立即關閉 |
| 行內輸入於呼叫當下讀為快照,每鍵一次 | R9 | `test/unit-WBatch.test.mjs` | 已套 |
| 相對 `logFd` 與工作項之工作目錄於呼叫當下定案 | R10 | `test/unit-cwd.test.mjs`、`test/unit-abspath.test.mjs` | 已套(晚於 1.0.100) |

- 設定檔無法解析之訊息只帶行列(R5 第 4 點,`test/unit-WBatch.test.mjs`、`test/api-cli.test.mjs`).

## 測試

- `npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`);`WBatch.test.mjs` 僅 Windows 執行且須 `bin/wbat.exe` 已存在(編譯產物,不入版控),其餘不需 exe.
- 最近一次驗證:2027-01-01(本機 Windows、wsemi 1.9.135):127 案通過、1 案略過.
- Linux 最近一次實跑:晚於 1.0.98 之工作樹,於容器跑 `unit-WBatch`、`api-cli`:89 案通過、3 案略過、1 案失敗(只在收尾:〈指向資料夾之連結(junction)〉以 `rmdirSync` 拆連結,於非 Windows 不適用;其斷言皆通過).

## 已知缺口與待辦

- `bin/wbat.exe`、`dist/` 為既有編譯產物,內含編譯當時之依賴與舊行為;改 `src/` 後由發布流程重建,`test/WBatch.test.mjs` 之通過不證明 exe 已含現行 `src/` 之行為.
- 非 Windows 系統之 `logFd`(`fsChkFileTarget`、分隔字元之合併、R10 之相接)只以替身模擬驗過,未於 Linux 實跑.
- 工作目錄本身含僅能以 `\\?\` 建立之名稱者,定案後之絕對 log 路徑會被拒寫(R10 已知限制).
- 元素層級之型別檢測(要求每個元素為物件)未加:現行定義為元素無效記入 `invalid prog`(R5 刻意不做),是否改為整體 reject 待使用者裁示.
- `logWhenError` 之 error log 實際只在 `core` 內部拋錯時寫入(輸入無效、設定檔無法讀取或解析時尚未取得設定);工作項執行失敗只記入回傳之 `msg`,屬既有設計.
- 無未完成之規則.

## 最近一輪

### ip2096(2027-01-01)

- 建置設定補列 Node 內建模組 `os`(wsemi 1.9.135 起需要),全套已含以新設定編譯之 `wbat.exe`.
- 相對 `logFd` 與工作項之工作目錄於呼叫當下定案(R10);全套 127 通過、0 失敗、1 略過;新舊對拍 42 筆相同;機械變異 45 項殺 44、等價 1.
