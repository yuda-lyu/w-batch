# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.

- 盤點指令一律用 `git grep`;站點狀態:**已套 / 未套 / 刻意不套**(附理由).
- 建立:2026-11-26(wsemi 1.9.80 列舉函數遷移輪,原無 `sgud/`).

## R1 以 wsemi 列舉 log 資料夾時須明示層數(wsemi 1.9.80 起)

- 規格來源:wsemi 破壞性變更第 83 項(1.9.80):`fsTreeFolder` 等列舉函數之第 2 參數由 `levelLimit`(舊預設 1 層)改為 opt 物件,`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**;給數字拋 `invalid opt: must be an object`.
- 規則:本套件之 log 檔由 `logMsg` 直接置於 `logFd` 下(檔名見 R6),無子資料夾;範例與測試取 log 檔(取列舉結果之最後一項)時一律寫 `{ levelLimit: 1 }`(保持只列第 1 層之語意),不省略第 2 參數、不給數字.
- 本庫 `src/` 之執行碼不呼叫 wsemi 之列舉函數(0 處),只有根目錄範例與測試.
- 盤點:`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'`(判準:每處第 2 參數皆為 `{ levelLimit: 1 }`).
- 站點全集(2026-11-26):

  | 站點 | 傳值 | 判準 |
  |---|---|---|
  | `g.mjs:9` | `{ levelLimit: 1 }` | 已套 |
  | `test/WBatch.test.mjs:29` | `{ levelLimit: 1 }` | 已套 |
  | `src/`、README、JSDoc | — | 0 站點 |

- 測試:`test/WBatch.test.mjs`(僅 Windows;執行 `bin/wbat.exe` 並以 `bin/setting.json` 之 `logFd` 讀回本次新增之 log 檔,斷言離開狀態、檔名與**每一項之內容**;只斷言項數者於工作項執行失敗時照樣通過).

## R2 寫 log 之失敗與工作結果分開,`WBatch` 之 Promise 必落定

- 規格來源:排程第 951 項③(下游盤查之中3/WB2:`logFd` 不可寫時 `logMsg` 於 `.then`、`.catch` 內各拋一次,Promise 永不落定並另生 unhandledRejection);跨套件規格「輸入參數之檢測機制」§5.1(回傳 Promise 者 reject、不懸置)與 V17(無殘留).
- 規則:
  1. 工作之結果(`core` 之 resolve 值或 reject 值)先取得,寫 log 於其後;寫 log 之失敗**不改變**回傳或 reject 之值,也不使 Promise 懸置或另生 unhandledRejection.
  2. 寫 log 之出口只有 `logMsg` 一處,以 wsemi `fsCreateFile` 寫入(排他建立、回結果物件、自建上層資料夾;檔名見 R6),`logMsg` 整體 try/catch 兜底,不外拋.
  3. 失敗之通道為 `console.error('failed to output <success|error>: <原因>')`(原因經 wsemi `getErrorMessage`;回報本身亦包 try/catch,`console.error` 被換成會拋者亦不外拋);成功為 `console.log('output <success|error> to: <絕對路徑>')`(寫入後才印).
  3-1. error log 之內容為 reject 之文字(`getRejectText` 單一位置):字串照舊;其餘取 wsemi `getErrorMessage` 之文字,不直接序列化(`Error` 會得到 `{}`),不含堆疊;帶系統或 Node 錯誤碼者以其 `useCodeMsg` 改取固定詞彙(`operation failed (code <錯誤碼>)`),不含路徑.reject 之值本身不變.
  4. 理由:工作(外部程式)已執行完畢、其副作用不可撤回,因寫 log 失敗而 reject 會使呼叫端重試而重複執行;resolve 之 `msg` 已含該 log 將記錄之全部內容,呼叫端不因 log 失敗而失去資訊.
- 刻意不做:不把寫 log 失敗併入 resolve 之 `msg`(`msg` 即 log 內容,併入會使成功 log 與回傳值不同);不加選項讓寫 log 失敗改為 reject(無使用端需求).
- 盤點:`git grep -nE "writeFileSync|fsWriteText|fsCreateFile\(|\.then\(|\.catch\(" -- src/WBatch.mjs`(3 處);`git grep -nE "o2j\(" -- src/WBatch.mjs`(1 處,錯誤經 `getRejectText`).

  | 站點 | 判準 |
  |---|---|
  | `src/WBatch.mjs` `logMsg` 內 `o2j(…)`(log 內容) | 已套(第 3-1 點) |
  | `src/WBatch.mjs` `logMsg` 內 `fsCreateFile`(唯一寫 log 處;`readSetting` 之 `readFileSync` 為讀) | 已套 |
  | `src/WBatch.mjs` `logMsg` 之 try/catch 兜底與 `console.error` | 已套 |
  | `src/WBatch.mjs` 尾段:`core` 之成敗以 try/catch 先取得,再依 `cfg.logWhenError`／`cfg.logWhenSuccess` 寫 log,最後 `return`／`Promise.reject` 原值 | 已套 |
  | `execProcess(...).then().catch()`(工作項之失敗就地收進 `msg`) | 刻意不套(非寫 log) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R2 寫 log 失敗與工作結果分開`(成功路徑、錯誤路徑、祖先為檔案、寫入後之回報 `console.log` 意外拋錯、回報 `console.error` 拋錯各一案;含 NUL 之 `logFd` 於入口即拒,歸 R3)與 `寫 log 成功(內容與格式不變)`.

## R3 `settings.logFd` 之入口檢測:給了而無效即拒,先於任何副作用

- 規格來源:排程第 951 項③;跨套件規格「輸入參數之檢測機制」§2 K3 之例外(決定寫入目標之 opt,給了而無效即拒、不改用預設)、K9(訊息不回顯輸入值)、§5.1(Promise 者 reject)、V17(檢測先於副作用).
- 規則:
  1. `logFd` 為 `undefined` 或 `null` 視為未給;給了即須先通過 wsemi `chkPath(v, 'settings.logFd')`(非空字串且不含 NUL;非字串須於組路徑之前擋下),再以 `fsChkFileTarget(<logFd 內之一個檔案路徑>, 'settings.logFd')` 判定其內可否寫入 log 檔(與寫檔函數同一套名稱與上層之判定),否則整體 reject 其固定訊息(`invalid settings.logFd: ` 起首,不帶輸入值).判定只查狀態,不建立任何項目.所用檔名為固定之 `w-batch-check.log`,不屬 log 檔名之樣式,不致遇同名之既存項目.
  1-1. 路徑是否為檔案一律以連結所指判定:`logFd`(`fsChkFileTarget` 跟進上層之連結,所指不存在者亦拒)與設定檔路徑(`readSetting`,`followLink: true`)皆然.
  1-2. 所檢測者即所寫入者:log 檔路徑之前段一律由 `getFdPre` 組成(補結尾之分隔字元,連續之分隔字元併為一個,起首者除外),檢測與寫 log 共用.併為一個之理由:非 Windows 之系統對 `<檔案>/` 查詢狀態會失敗,`fsChkFileTarget` 逐層往上找既存項目時會略過該檔案而放行 `<檔案>//`、`<檔案>//<子夾>`(回饋 #10).不用 `path.join`、`path.resolve`(其以字面化簡 `..`,遇連結會指到另一處);反斜線只於 Windows 為分隔字元.
  2. 全部項目先掃描並檢測(`readItem`,遇錯即停),其後才執行工作項(唯一之 `pmSeries`);故置於工作項之後之設定項,其無效之 `logFd` 亦先於任何工作之執行而拒.
  3. `logWhenSuccess`、`logWhenError` 為布林類,給了而非布林者視為未給(沿用前一設定項之值或預設,K3);不屬 K3 例外.
  3-1. 同一設定項之三鍵先全部讀完,並先套用 `logWhenSuccess`、`logWhenError`,再檢測 `logFd`:該項被拒時其 `logWhenError` 已生效,與鍵之先後無關.
  4. 因設定項無效而 reject 時,若其前已套用有效之 `logFd` 且 `logWhenError` 不為 `false`,仍寫 error log 至該前一設定項之資料夾(有 `logFd` 才有地方記錄;README 與 JSDoc 已載).
- 刻意不做:不檢查須實際寫入才得知者(權限、磁碟空間、檢測後才改變之狀態),亦不檢查上層各段之長度(`fsChkFileTarget` 預設不判),此類於執行期由 R2 處置.上層為既有檔案、名稱不合者不需寫入即可判定,已於入口拒絕.
- 盤點:`git grep -nE "chkLogFd|chkPath\(|fsChkFileTarget\(|getFdPre\(|fsIsFile\(" -- src/WBatch.mjs`(判準:`chkPath(`、`fsChkFileTarget(` 各 1 處;`getFdPre(` 定義 1 處、使用 2 處;`fsIsFile(` 1 處且帶 `{ followLink: true }`).

  | 站點 | 判準 |
  |---|---|
  | `chkLogFd`(`chkPath`＋`fsChkFileTarget`)與 `readItem` 內之 `logFd` 套用 | 已套 |
  | `logMsg` 之 `getFdPre(cfg.logFd)` | 已套(與檢測同一組法) |
  | `readSetting` 之 `fsIsFile`(設定檔路徑) | 已套(`followLink: true`) |
  | `logWhenSuccess`、`logWhenError` 之 `isbol` 判定 | 已套(K3:非布林視為未給) |
  | 設定檔字串輸入(`readSetting` 後同一路徑) | 已套(同一 `core`) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R3 logFd 入口檢測`(既有檔案、結尾帶分隔字元之既有檔案、7 種無效型別、含 NUL、純空白、寫不出 log 之 10 種寫法各一案、上層為連結、有效之 10 種寫法照常寫 log、指向檔案之連結〔`logFd` 與設定檔〕、指向資料夾之 junction、null/未給、置於工作項之後、多設定項、設定檔輸入、非布林布林鍵).檔案之符號連結以 `fs.lstatSync` 替身模擬(Windows 建立檔案符號連結需系統管理員或開發人員模式).同檔之 `R3 logFd 尾端之分隔字元與「.」段`(各種尾端寫法、只有一個分隔字元者照常通過、Windows 之 `\\` 與 `/` 於入口拒絕)與 `R3 被拒之設定項`(與鍵之先後無關、前後兩項之 `logWhenError`);非 Windows 之狀態查詢以替身模擬,並於 Linux 容器實跑過.

## R4 設定每次呼叫各自持有,不用模組級可變狀態

- 規格來源:排程第 951 項③(下游盤查之 N3:`logFd` 等為模組級變數,前次呼叫之設定殘留至下次).
- 規則:`src/` 不得有存放設定之模組頂層可變狀態(`let`／`var`);唯一例外為 `seqLog`(log 序號之起點,見 R6:只影響由第幾號起試,不影響設定、回傳值與不覆蓋之保證);`logFd`、`logWhenSuccess`、`logWhenError` 存於 `WBatch` 內每次呼叫新建之 `cfg`(預設 `''`／`false`／`true`);前次呼叫之設定不影響下次,同時進行之多次呼叫互不覆蓋;`logFd` 末端分隔字元之補足只作用於區域變數,不回寫 `cfg`.
- 盤點:`git grep -nE "^(let|var) " -- src/WBatch.mjs`(判準:只有 `seqLog` 1 處).
- 站點:原 3 處模組級變數(`logFd`、`logWhenSuccess`、`logWhenError`)皆已改為 `cfg` 之鍵,已套.
- 測試:`test/unit-WBatch.test.mjs` 之 `R4 設定每次呼叫各自持有`(第二次不給設定、只給 `logFd`、`logWhenError` 回預設、輸入無效之 reject 不寫入前次之 `logFd`、並行呼叫、同一呼叫內多設定項).

## R5 設定檔內容與行內設定走同一型別檢測(單一位置),無效形狀以同一固定訊息拒絕

- 規格來源:排程第 951 項③續(主控 2026-12-06 裁示:設定檔內容為 `[]` 等無效形狀時 resolve、行內 `[]` 則 reject,違「所有入口一致」);process_principle〈〇之一〉第 4 條(所有入口一致)、輸入參數之檢測機制 §5.1(回傳 Promise 者 reject 固定訊息)、K9(不回顯輸入值)、V17(檢測先於副作用).
- 規則:
  1. `core` 先取得 `s`(字串輸入為 `readSetting` 讀得之內容,陣列輸入為其本身),再於**單一位置**以 `isearr(s)` 檢測:須為非空陣列;空陣列、只含一個空元素之陣列(`[null]`、`['']`、`[{}]`,wsemi `isearr` 之定義)與非陣列之值(物件含 `{}` 與以鍵對應各項之物件映射、字串、數字、`null`、布林)皆無效.
  2. 無效者整體以固定訊息 `input is not a string for path of json file or not an array for settings` reject(行內與設定檔同一句,不帶輸入值),先於任何設定之套用與工作之執行.
  3. 元素層級之無效(非物件、`prog` 無效)不 reject,記入 `invalid prog`(JSDoc 既有定義,本輪不改).
  3-1. 元素給了(非 `undefined` 與 `null`)`settings` 者為設定項;`settings` 非一般物件(wsemi `isPlainObj`:類別實例、陣列、函數、`Map` 等皆非;帶 `Symbol.toStringTag` 或無原型之一般物件為是)、或同一元素另給了 `prog` 者為**設定錯誤**,整次以固定訊息 `invalid inp[<索引>].settings: must be an object`、`invalid inp[<索引>]: must not have both settings and prog` reject(不帶輸入值),一個程式都不執行.理由:與第 3 點不同,此兩者會使設定或程式被靜默略過而看不出來.
  4. 設定檔不存在為 `input path is not file`;讀取失敗為 `Error`,訊息固定為 `failed to read the settings file (code <錯誤碼>)`,不帶路徑,錯誤碼另存於 `code`;無法解析為 `Error`,訊息固定為 `invalid inp: must be a valid JSON5 file (line <行>, column <列>)`,不帶檔案內容(內容可能含密碼;2026-12-24 起,原為解析器之 `SyntaxError`);其在檢測之前(尚無內容可檢).
- 刻意不做:不加「元素須為物件」之元素層級檢測(會使既有以 `invalid prog` 記錄之輸入改為整體 reject,屬另一項行為改變,待使用者裁示);不另判巢狀過深(json5 之解析不遞迴,10 萬層照常解析,測試已釘住;其解析錯誤一律帶行列);不收物件映射形式之設定檔(README 從未載明,與行內一致即拒).
- 盤點:`git grep -nE "isearr|readSetting\(|pmSeries\(" -- src/WBatch.mjs`(判準:`isearr` 於 `core` 只出現 1 處,在 `readItem` 之掃描與唯一之 `pmSeries` 之前;`pmSeries` 吃掃描所得之快照 `vs`).

  | 站點 | 判準 |
  |---|---|
  | `core` 之 `isearr(s)`(行內與設定檔內容共用) | 已套 |
  | `readSetting`(讀檔、解析;不判形狀) | 刻意不套(形狀由 `core` 單一位置判) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R5 設定檔內容與行內設定走同一型別檢測`(設定檔 9 種無效形狀、物件映射、行內 10 種輸入各一組)與 `工作項與設定項之處理(行為不變)` 內「設定檔內容為合法之非空陣列照常執行」案;`R5 設定項之設定錯誤`(第 3-1 點、讀取失敗、深層巢狀);`test/api-cli.test.mjs` 之離開碼案.

## R6 log 檔不覆蓋既有檔案(同名改加序號)

- 規格來源:排程第 1367 項(`sgud/feedback/feedback.md` 2026-12-06 第一列:檔名時間只到秒,同一秒內第二個同類型 log 覆蓋前者).
- 規則:
  1. 檔名為 `<type>-<now2strp()>.log`;同名已存在時依序改為 `<type>-<時間>_2.log` … `_1000.log`;全部存在即視為寫 log 失敗(依 R2 回報,不改工作結果),不覆蓋.
  2. 寫入一律排他建立(wsemi `fsCreateFile`,flag 'wx'),不得以「先查不存在、再覆寫式寫入」代之(他行程可於其間建立同名檔).
  3. 只有「同名已存在」(`fsCreateFile` 之 `error.code` 為 `EEXIST`)才改試下一序號;其他失敗不重試,含上層為檔案(`ENOTDIR`)、讀不到狀態(`EPERM`、`EBUSY` 等)與無代碼之引數無效.wsemi 1.9.128 起「同名已存在」由字串改為帶 `code` 之 Error,故不比對訊息文字;該版起 `EEXIST` 只表示該名稱已被占用.
  4. 起試之號:同一行程於同一秒內已寫過同類型至同資料夾(以絕對路徑認定)者,由上次成功之後一號起試,不逐號查過既有檔(否則第 n 次須查 n 次,總次數成平方);只記最近一秒,換秒即清空,不累積.故同一秒內較小之號其檔被刪除者不再使用(文件載明).起點只是省去查詢,是否占用仍由第 2 點之排他建立決定,故他行程之檔、時鐘撥回皆不致覆蓋.寫入失敗者不記.
- 選序號而不加毫秒之理由:毫秒仍可能同值(並行呼叫、多行程),不能保證不覆蓋;序號配排他建立可保證,且無同名時檔名與前版相同.
- 盤點:`git grep -nE "fsCreateFile\(|fsWriteText\(|writeFileSync\(" -- src`(判準:只有 1 處 `fsCreateFile(`,無覆寫式寫入).
- 站點:`src/WBatch.mjs` `logMsg`(已套).
- 測試:`test/unit-WBatch.test.mjs` 之 `R6 同一秒內之同類型 log 不覆蓋`(固定時鐘;循序、error 類型、並行、既有檔、檢查後寫入前被搶先、上限 _1000 之兩側、非同名失敗不重試)與 `R6 同一行程同一秒內之下一次寫入由上次之後一號起試`(以實際碰過之檔名斷言次數不隨既有檔數增加;另含路徑寫法、換秒與撥回、他行程占用、寫入失敗、上限).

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

## R8 工作項之執行:引數、編碼、時限與無法啟動之說明

- 規格來源:排程第 1778 項(外部審查);跨套件規格「輸入參數之檢測機制」K3(opt 無效用預設)、K9(訊息不回顯輸入值).
- 規則:
  1. 程式一律經 wsemi `execProcess` 執行(唯一站點),**不經 shell**、不自寫行程層.
  2. `args`:字串(含空字串)為**一個**引數,`''` 與 `['']` 相同;陣列之各元素各為一個引數;未給為無引數;其餘由 `execProcess` 以錯誤文字記入 `msg`,其後照常執行.
  3. `codeCmd`:預設 `'auto'`(先以 utf-8 解碼,遇非 utf-8 之位元組改用系統字碼頁),utf-8 之輸出結果不變;工作項可給同名鍵指定編碼,非非空字串者視為未給.
  4. `timeout`(毫秒,名稱照 `execProcess`):大於 0 至 2147483647 之數字才限時(數字字串亦收,可帶小數;判定在 `execProcess`,本套件原樣轉交),逾時即結束該程式與其子孫並以 `timeout[<毫秒>ms]:` 起首之文字記入,其後照常執行;未給或其餘之值(含超過上限者)不限時.
  5. 無法啟動者之文字(`spawn[<錯誤碼>]:` 起首)只有兩類於末行另加說明(`getRunErr` 單一位置):`ENOENT` 為 `program not found`,`EINVAL`、`EFTYPE`、`EACCES` 為 `program cannot be run directly`,皆附 Windows 批次檔之提示;其他錯誤碼(如 `EMFILE`)與程式自身之輸出不加,文件亦須如此寫.
  6. README 之 `cmd /c call` 範例由測試自 README 取出實跑,改範例即須仍可執行.
  7. 程式得不到輸入:其標準輸入於啟動後立即關閉(由 `execProcess` 處理,須 wsemi 1.9.130 以上),讀標準輸入至結尾之程式正常結束;其餘可能不結束之程式仍須給 `timeout`.
- 盤點:`git grep -nE "execProcess\(|getRunErr\(|readArgs\(" -- src/WBatch.mjs`(判準:`execProcess(` 1 處;兩個輔助函數各定義 1 處、使用 1 處).

  | 站點 | 判準 |
  |---|---|
  | `core` 內 `execProcess(prog, args, opt)` | 已套 |
  | `src/compile.mjs` | 0 站點(不執行程式) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R8 工作項之執行`.

## R9 行內輸入於呼叫當下讀為快照

- 規格來源:排程第 1778 項(外部審查);跨套件規格「輸入參數之檢測機制」V11(每鍵只讀一次)、V17(檢測先於副作用).
- 規則:行內之 `inp` 於 `WBatch()` 返回 Promise 之前**同步**讀完,每元素之每鍵只讀一次,陣列型之 `args` 複製其元素;其後對 `inp`、元素、`args` 之修改、刪除、補鍵皆不影響本次執行.執行階段只用快照 `vs`,不再讀 `inp`.陣列之空位略過.
- 盤點:`git grep -nE "get\((v|settings)," -- src/WBatch.mjs`(判準:8 處,全在 `readItem` 內,8 個鍵各 1 處).

  | 站點 | 判準 |
  |---|---|
  | `readItem` 讀 `settings`、`prog`、`args`、`codeCmd`、`timeout`、`logFd`、`logWhenSuccess`、`logWhenError` | 已套 |
  | 設定檔輸入 | 已套(同一 `readItem`;內容為本次呼叫自行解析,他人改不到) |

- 測試:`test/unit-WBatch.test.mjs` 之 `R9 行內輸入於呼叫當下讀為快照`(改值、刪鍵、補鍵、每鍵一次、空位).

## R10 路徑與工作目錄於呼叫當下定案

- 規格來源:跨套件規格「輸入參數之檢測機制」V25(相對路徑於檢測之後、任何等待之前定案);呼叫端於批次執行期間切換工作目錄者,不得改變讀寫何處、於何處執行.
- 規則:
  1. `WBatch()` 返回 Promise 之前取得 `process.cwd()`,各工作項之程式皆以其為 `opt.cwd` 執行(`prog` 與 `args` 之相對路徑依之);取不到(目錄已被刪除)者不給 `cwd`.
  2. `logFd` 之相對路徑於 `readItem` 套用當下經 `toAbsFd` 接上工作目錄;寫 log 只用該值.
  3. 設定檔路徑與其內容於第一個等待之前同步讀完(`readSetting` 為同步函數),故其相對路徑不需轉換.
  4. **`toAbsFd` 只做字串相接**:不以 `path.join`、`path.resolve` 處理使用端所給之部分(其以字面化簡 `..`,遇連結會指到另一處,見 R3 第 1-2 點);`path.resolve` 只用於求基準(`.`、Windows 之磁碟代號 `D:`、根 `\`),其結果為工作目錄本身,不含使用端之片段.完整路徑與取不到工作目錄者原樣.
- 取捨:不以 `path.resolve(logFd)` 一次到位(會化簡 `..`);也不改在寫 log 時 `chdir`(行程層級之狀態,影響他處).
- 已知限制:工作目錄本身含僅能以 `\\?\` 建立之名稱(Windows:以點或空白結尾之段、保留裝置名)或孤立代理碼元者,定案後之絕對路徑會被 wsemi `fsCreateFile` 之字面檢查拒收(依 R2 只回報),改前以相對路徑寫入可成.
- 盤點:`git grep -nE "process\.cwd\(|toAbsFd\(|readSetting\(|cwd," -- src`(判準:`process.cwd(` 1 處(WBatch 入口);`toAbsFd(` 定義 1 處、使用 1 處;`readSetting(` 定義 1 處、使用 1 處且無 `await`;`cwd,` 於工作項之 `opt`).

  | 站點 | 判準 |
  |---|---|
  | `WBatch` 入口取 `cwd`,經工作項之 `opt.cwd` 傳給 `execProcess` | 已套 |
  | `readItem` 之 `cfg.logFd = toAbsFd(getFdPre(_logFd))` | 已套 |
  | `readSetting`(設定檔路徑) | 刻意不套(同步讀完,無等待) |
  | `logMsg`(寫 log 與其 `console.log` 之絕對路徑) | 已套(只用 `cfg.logFd`) |
  | `src/compile.mjs`(命令列引數之設定檔路徑) | 刻意不套(直接交 `WBatch`,同上) |

- 測試:`test/unit-cwd.test.mjs`(子行程於呼叫後立即切換工作目錄:相對 `logFd` 之 6 種寫法、設定檔、相對之 `prog`、error log、絕對路徑、取不到工作目錄)、`test/unit-abspath.test.mjs`(`toAbsFd` 之 win32 與 posix 轉換,以注入 `path` 與替換 `process.cwd` 驗).

## 執行指令

- 全套:`npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`);只跑本套件之 `src` 測試:`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-WBatch.test.mjs test/api-cli.test.mjs`(不需 `bin/wbat.exe`).
- 測試之夾具在 `test/_tmp/unit-WBatch/`、`test/_tmp/api-cli/`(gitignore,測完由 `after` 刪除).
