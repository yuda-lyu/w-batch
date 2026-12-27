# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.

- 盤點指令一律用 `git grep`;站點狀態:**已套 / 未套 / 刻意不套**(附理由).
- 建立:2026-11-26(wsemi 1.9.80 列舉函數遷移輪,原無 `sgud/`).

## R1 以 wsemi 列舉 log 資料夾時須明示層數(wsemi 1.9.80 起)

- 規格來源:wsemi 破壞性變更第 83 項(1.9.80):`fsTreeFolder` 等列舉函數之第 2 參數由 `levelLimit`(舊預設 1 層)改為 opt 物件,`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**;給數字拋 `invalid opt: must be an object`.
- 規則:本套件之 log 檔由 `logMsg` 直接置於 `logFd` 下(檔名見 R6,`src/WBatch.mjs:226`),無子資料夾;範例與測試取 log 檔(取列舉結果之最後一項)時一律寫 `{ levelLimit: 1 }`(保持只列第 1 層之語意),不省略第 2 參數、不給數字.
- 本庫 `src/` 之執行碼不呼叫 wsemi 之列舉函數(0 處),只有根目錄範例與測試.
- 盤點:`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'`(判準:每處第 2 參數皆為 `{ levelLimit: 1 }`).
- 站點全集(2026-11-26):

  | 站點 | 傳值 | 判準 |
  |---|---|---|
  | `g.mjs:9` | `{ levelLimit: 1 }` | 已套 |
  | `test/WBatch.test.mjs:26` | `{ levelLimit: 1 }` | 已套 |
  | `src/`、README、JSDoc | — | 0 站點 |

- 測試:`test/WBatch.test.mjs`(僅 Windows;執行 `bin/wbat.exe` 並以 `bin/setting.json` 之 `logFd` 讀回 log 檔,斷言內容之項數).

## R2 寫 log 之失敗與工作結果分開,`WBatch` 之 Promise 必落定

- 規格來源:排程第 951 項③(下游盤查之中3/WB2:`logFd` 不可寫時 `logMsg` 於 `.then`、`.catch` 內各拋一次,Promise 永不落定並另生 unhandledRejection);跨套件規格「輸入參數之檢測機制」§5.1(回傳 Promise 者 reject、不懸置)與 V17(無殘留).
- 規則:
  1. 工作之結果(`core` 之 resolve 值或 reject 值)先取得,寫 log 於其後;寫 log 之失敗**不改變**回傳或 reject 之值,也不使 Promise 懸置或另生 unhandledRejection.
  2. 寫 log 之出口只有 `logMsg` 一處,以 wsemi `fsCreateFile` 寫入(排他建立、回結果物件、自建上層資料夾;檔名見 R6),`logMsg` 整體 try/catch 兜底,不外拋.
  3. 失敗之通道為 `console.error('failed to output <success|error>: <原因>')`(原因經 wsemi `getErrorMessage`;回報本身亦包 try/catch,`console.error` 被換成會拋者亦不外拋);成功為 `console.log('output <success|error> to: <絕對路徑>')`(寫入後才印).
  4. 理由:工作(外部程式)已執行完畢、其副作用不可撤回,因寫 log 失敗而 reject 會使呼叫端重試而重複執行;resolve 之 `msg` 已含該 log 將記錄之全部內容,呼叫端不因 log 失敗而失去資訊.
- 刻意不做:不把寫 log 失敗併入 resolve 之 `msg`(`msg` 即 log 內容,併入會使成功 log 與回傳值不同);不加選項讓寫 log 失敗改為 reject(無使用端需求).
- 盤點:`git grep -nE "writeFileSync|fsWriteText|fsCreateFile\(|\.then\(|\.catch\(" -- src/WBatch.mjs`.

  | 站點 | 判準 |
  |---|---|
  | `src/WBatch.mjs` `logMsg` 內 `fsCreateFile`(唯一寫 log 處;`readSetting` 之 `readFileSync` 為讀) | 已套 |
  | `src/WBatch.mjs` `logMsg` 之 try/catch 兜底與 `console.error` | 已套 |
  | `src/WBatch.mjs` 尾段:`core` 之成敗以 try/catch 先取得,再依 `cfg.logWhenError`／`cfg.logWhenSuccess` 寫 log,最後 `return`／`Promise.reject` 原值 | 已套 |
  | `execProcess(...).then().catch()`(工作項之失敗就地收進 `msg`) | 刻意不套(非寫 log) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R2 寫 log 失敗與工作結果分開`(成功路徑、錯誤路徑、祖先為檔案、寫入後之回報 `console.log` 意外拋錯、回報 `console.error` 拋錯各一案;含 NUL 之 `logFd` 於入口即拒,歸 R3)與 `寫 log 成功(內容與格式不變)`.

## R3 `settings.logFd` 之入口檢測:給了而無效即拒,先於任何副作用

- 規格來源:排程第 951 項③;跨套件規格「輸入參數之檢測機制」§2 K3 之例外(決定寫入目標之 opt,給了而無效即拒、不改用預設)、K9(訊息不回顯輸入值)、§5.1(Promise 者 reject)、V17(檢測先於副作用).
- 規則:
  1. `logFd` 為 `undefined` 或 `null` 視為未給;給了即須通過 wsemi `chkPath(v, 'settings.logFd')`(非空字串且不含 NUL;不開 `nonBlank`)且 `fsIsFile(v, { followLink: true })` 為假,否則整體 reject 固定訊息 `invalid settings.logFd: must be a non-empty string`、`invalid settings.logFd: must not contain a NUL character` 或 `invalid settings.logFd: must be a folder path, not an existing file`(不帶輸入值).
  1-1. 路徑是否為檔案一律以連結所指判定(`followLink: true`):`logFd` 與設定檔路徑(`readSetting`)皆然.
  2. 全部設定項先循序掃描並檢測(第一個 `pmSeries`),工作項留待其後執行(第二個 `pmSeries`);故置於工作項之後之設定項,其無效之 `logFd` 亦先於任何工作之執行而拒.
  3. `logWhenSuccess`、`logWhenError` 為布林類,給了而非布林者視為未給(沿用前一設定項之值或預設,K3);不屬 K3 例外.
  4. 因設定項無效而 reject 時,若其前已套用有效之 `logFd` 且 `logWhenError` 不為 `false`,仍寫 error log 至該前一設定項之資料夾(有 `logFd` 才有地方記錄;README 與 JSDoc 已載).
- 刻意不做:不檢查「可寫」(權限、祖先為檔案等無法在不產生副作用下預知者),此類於執行期由 R2 處置;空白字串(`'  '`)視為有效字串,不另拒(`chkPath` 不開 `nonBlank`).
- 盤點:`git grep -nE "chkLogFd|chkPath\(|fsIsFile\(" -- src/WBatch.mjs`(判準:`fsIsFile(` 2 處皆帶 `{ followLink: true }`;`chkPath(` 1 處).

  | 站點 | 判準 |
  |---|---|
  | `chkLogFd`(`chkPath`＋`fsIsFile`)與第一個 `pmSeries` 內之 `logFd` 套用 | 已套 |
  | `readSetting` 之 `fsIsFile`(設定檔路徑) | 已套(`followLink: true`) |
  | `logWhenSuccess`、`logWhenError` 之 `isbol` 判定 | 已套(K3:非布林視為未給) |
  | 設定檔字串輸入(`readSetting` 後同一路徑) | 已套(同一 `core`) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R3 logFd 入口檢測`(既有檔案、結尾帶分隔字元之既有檔案、7 種無效型別、含 NUL、純空白通過、指向檔案之連結〔`logFd` 與設定檔〕、指向資料夾之 junction、null/未給、置於工作項之後、多設定項、設定檔輸入、非布林布林鍵).檔案之符號連結以 `fs.lstatSync` 替身模擬(Windows 建立檔案符號連結需系統管理員或開發人員模式).

## R4 設定每次呼叫各自持有,不用模組級可變狀態

- 規格來源:排程第 951 項③(下游盤查之 N3:`logFd` 等為模組級變數,前次呼叫之設定殘留至下次).
- 規則:`src/` 不得有模組頂層之可變狀態(`let`／`var`);`logFd`、`logWhenSuccess`、`logWhenError` 存於 `WBatch` 內每次呼叫新建之 `cfg`(預設 `''`／`false`／`true`);前次呼叫之設定不影響下次,同時進行之多次呼叫互不覆蓋;`logFd` 末端分隔字元之補足只作用於區域變數,不回寫 `cfg`.
- 盤點:`git grep -nE "^(let|var) " -- src/WBatch.mjs`(判準:0 處).
- 站點:原 3 處模組級變數(`logFd`、`logWhenSuccess`、`logWhenError`)皆已改為 `cfg` 之鍵,已套.
- 測試:`test/unit-WBatch.test.mjs` 之 `R4 設定每次呼叫各自持有`(第二次不給設定、只給 `logFd`、`logWhenError` 回預設、輸入無效之 reject 不寫入前次之 `logFd`、並行呼叫、同一呼叫內多設定項).

## R5 設定檔內容與行內設定走同一型別檢測(單一位置),無效形狀以同一固定訊息拒絕

- 規格來源:排程第 951 項③續(主控 2026-12-06 裁示:設定檔內容為 `[]` 等無效形狀時 resolve、行內 `[]` 則 reject,違「所有入口一致」);process_principle〈〇之一〉第 4 條(所有入口一致)、輸入參數之檢測機制 §5.1(回傳 Promise 者 reject 固定訊息)、K9(不回顯輸入值)、V17(檢測先於副作用).
- 規則:
  1. `core` 先取得 `s`(字串輸入為 `readSetting` 讀得之內容,陣列輸入為其本身),再於**單一位置**以 `isearr(s)` 檢測(`src/WBatch.mjs:118`):須為非空陣列;空陣列、只含一個空元素之陣列(`[null]`、`['']`、`[{}]`,wsemi `isearr` 之定義)與非陣列之值(物件含 `{}` 與以鍵對應各項之物件映射、字串、數字、`null`、布林)皆無效.
  2. 無效者整體以固定訊息 `input is not a string for path of json file or not an array for settings` reject(行內與設定檔同一句,不帶輸入值),先於任何設定之套用與工作之執行.
  3. 元素層級之無效(非物件、`prog` 無效)不 reject,記入 `invalid prog`(JSDoc 既有定義,本輪不改).
  4. 設定檔不存在為 `input path is not file`;無法解析為 `Error`,訊息固定為 `invalid inp: must be a valid JSON5 file (line <行>, column <列>)`,不帶檔案內容(內容可能含密碼;2026-12-24 起,原為解析器之 `SyntaxError`);其在檢測之前(尚無內容可檢).
- 刻意不做:不加「元素須為物件」之元素層級檢測(會使既有以 `invalid prog` 記錄之輸入改為整體 reject,屬另一項行為改變,待使用者裁示);不收物件映射形式之設定檔(README 從未載明,與行內一致即拒).
- 盤點:`git grep -nE "isearr|readSetting\(|pmSeries\(" -- src/WBatch.mjs`(判準:`isearr` 於 `core` 只出現 1 處且在兩個 `pmSeries` 之前;兩個 `pmSeries` 吃已檢測之 `s` 與由其收集之 `vs`).

  | 站點 | 判準 |
  |---|---|
  | `core` 之 `isearr(s)`(行內與設定檔內容共用) | 已套 |
  | `readSetting`(讀檔、解析;不判形狀) | 刻意不套(形狀由 `core` 單一位置判) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R5 設定檔內容與行內設定走同一型別檢測`(設定檔 9 種無效形狀、物件映射、行內 10 種輸入各一組)與 `工作項與設定項之處理(行為不變)` 內「設定檔內容為合法之非空陣列照常執行」案.

## R6 log 檔不覆蓋既有檔案(同名改加序號)

- 規格來源:排程第 1367 項(`sgud/feedback/feedback.md` 2026-12-06 第一列:檔名時間只到秒,同一秒內第二個同類型 log 覆蓋前者).
- 規則:
  1. 檔名為 `<type>-<now2strp()>.log`;同名已存在時依序改為 `<type>-<時間>_2.log` … `_1000.log`;全部存在即視為寫 log 失敗(依 R2 回報,不改工作結果),不覆蓋.
  2. 寫入一律排他建立(wsemi `fsCreateFile`,flag 'wx'),不得以「先查不存在、再覆寫式寫入」代之(他行程可於其間建立同名檔).
  3. 只有「同名已存在」(`fsCreateFile` 之 `error.code` 為 `EEXIST`)才改試下一序號;其他失敗不重試,含上層為檔案(`ENOTDIR`)、讀不到狀態(`EPERM`、`EBUSY` 等)與無代碼之引數無效.wsemi 1.9.128 起「同名已存在」由字串改為帶 `code` 之 Error,故不比對訊息文字;該版起 `EEXIST` 只表示該名稱已被占用.
- 選序號而不加毫秒之理由:毫秒仍可能同值(並行呼叫、多行程),不能保證不覆蓋;序號配排他建立可保證,且無同名時檔名與前版相同.
- 盤點:`git grep -nE "fsCreateFile\(|fsWriteText\(|writeFileSync\(" -- src`(判準:只有 1 處 `fsCreateFile(`,無覆寫式寫入).
- 站點:`src/WBatch.mjs` `logMsg`(已套).
- 測試:`test/unit-WBatch.test.mjs` 之 `R6 同一秒內之同類型 log 不覆蓋`(固定時鐘;循序、error 類型、並行、既有檔、檢查後寫入前被搶先、上限 _1000 之兩側、非同名失敗不重試).

## R7 命令列之離開碼反映批次是否完成

- 規格來源:排程第 1367 項(`compile.mjs` 於未給路徑或 `WBatch` reject 時離開碼仍 0,排程無從判定失敗).
- 規則:未給設定檔路徑、或 `WBatch` reject 時設 `process.exitCode = 1`(不呼叫 `process.exit`,使輸出寫完),輸出內容不變;批次完成為 0,工作項之失敗只記入結果、不改離開碼.
- 盤點:`git grep -nE "exitCode|console\.log" -- src/compile.mjs`.

  | 站點 | 判準 |
  |---|---|
  | `src/compile.mjs` 未給路徑之分支 | 已套 |
  | `src/compile.mjs` `.catch` | 已套 |
  | `src/compile.mjs` `.then` | 刻意不套(批次完成,離開碼 0) |

- 測試:`test/api-cli.test.mjs`(以 `node src/compile.mjs` 子行程斷言離開碼與輸出).`bin/wbat.exe` 之行為隨下次建置生效.

## 執行指令

- 全套:`npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`);只跑本套件之 `src` 測試:`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-WBatch.test.mjs test/api-cli.test.mjs`(不需 `bin/wbat.exe`).
- 測試之夾具在 `test/_tmp/unit-WBatch/`、`test/_tmp/api-cli/`(gitignore,測完由 `after` 刪除).
