# 狀態(現況)

本檔記當前已開發功能之最新狀態:各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本.只記現況,不寫過程(過程見 `sgud/exp/experience.md`).更新:2026-12-26.

- 套件:`w-batch`(批次執行外部程式並依設定記錄成功/失敗 log,可以 sea 編譯為 `wbat.exe`);`package.json` 版本 1.0.90,wsemi `^1.9.117`;下列 R6、R7 與 R3 之 NUL、連結判定晚於 1.0.90.

## 功能與規則對照

| 功能 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|
| 依設定檔批次執行並寫 log 至 `logFd` | R1(範例與測試之列舉層數) | `test/WBatch.test.mjs`(經 `bin/wbat.exe`)、`test/unit-WBatch.test.mjs`(直測 `src/`) | 已套(R1 之 2 處皆 `{ levelLimit: 1 }`;`src/` 執行碼 0 處) |
| 寫 log 失敗與工作結果分開,Promise 必落定 | R2 | `test/unit-WBatch.test.mjs` | 已套(`fsWriteText`＋`logMsg` 兜底;失敗以 `console.error` 回報,不改回傳值) |
| `settings.logFd` 入口檢測(給了而無效即拒,先於任何工作;含 NUL 亦拒;`logFd` 與設定檔路徑之連結以所指判定) | R3 | `test/unit-WBatch.test.mjs` | 已套 |
| 設定每次呼叫各自持有(無模組級可變狀態) | R4 | `test/unit-WBatch.test.mjs` | 已套 |
| 設定檔內容與行內設定走同一型別檢測(非空陣列,無效形狀同一固定訊息) | R5 | `test/unit-WBatch.test.mjs` | 已套(元素層級之無效仍記 `invalid prog`,未改) |
| log 檔不覆蓋既有檔案(同名加序號 `_2`…`_1000`) | R6 | `test/unit-WBatch.test.mjs` | 已套(晚於 1.0.96:以 `error.code` 為 `EEXIST` 判定同名,須與 wsemi 1.9.128 同一次升級) |
| 命令列離開碼(批次未能完成為 1) | R7 | `test/api-cli.test.mjs` | 已套(`src/`;exe 待建置) |

- 設定檔無法解析之訊息只帶行列(R5 第 4 點,`test/unit-WBatch.test.mjs`、`test/api-cli.test.mjs`,2026-12-24;未發布).

## 測試

- `npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`):57 案(`test/unit-WBatch.test.mjs` 49 案、`test/api-cli.test.mjs` 7 案、`test/WBatch.test.mjs` 1 案);`WBatch.test.mjs` 僅 Windows 執行且須 `bin/wbat.exe` 已存在(編譯產物,不入版控),`unit-WBatch.test.mjs`、`api-cli.test.mjs` 不需 exe.
- 最近一次驗證:2026-12-26(晚於 1.0.96 之工作樹;以載入掛鉤指向 wsemi 1.9.128 之編譯複本,未安裝):3 檔逐檔共 62 案通過,其中 `unit-WBatch` 54 案(增 Windows 之 `logFd` 名稱 1 案);R6 之 6 案於改前 `src` 為紅、改後綠.
- 其前:2026-12-19(本機 Windows、wsemi 1.9.117):`npm test` 57 案通過(連跑 3 次),eslint(`.mjs`)0 problems.

## 已知缺口與待辦

- `bin/wbat.exe`、`dist/` 為既有編譯產物,內含編譯當時之依賴與舊行為;改 `src/` 後由發布流程重建,`test/WBatch.test.mjs` 之通過不證明 exe 已含現行 `src/` 之行為.
- 元素層級之型別檢測(要求每個元素為物件)未加:現行定義為元素無效記入 `invalid prog`(R5 刻意不做),是否改為整體 reject 待使用者裁示.
- `logWhenError` 之 error log 實際只在 `core` 內部拋錯時寫入(輸入無效、設定檔無法讀取或解析時,尚未取得設定,無 `logFd` 可寫);工作項執行失敗只記入回傳之 `msg`,屬既有設計,未改.
- 無未完成之規則.
