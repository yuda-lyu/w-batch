# 回饋

本檔記任務中發現之自有套件、全域技能、全域設定之調整與抽提提案(只增不改;處置結果另記一列,寫明承接哪一列).回饋只是紀錄與提案,實際修改走各自之通報管道.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-06 | 自有套件 | w-batch(本套件) | log 檔名之時間只到秒(`now2strp()`),同一秒內同類型之第二個 log 會覆蓋同名檔(內容被取代、檔案數不變).本輪因須維持檔名格式而未改;若有排程於同一秒內連續呼叫之情形,可評估改為毫秒或加序號(屬檔名格式之破壞性變更,須使用端同意) | `src/WBatch.mjs:216`;`test/unit-WBatch.test.mjs` 之 R4 首案曾因以「檔案數」判定第二次呼叫有無寫 log 而假綠,改以 console 之 `output <類型> to:` 行計次 |
| 2026-12-06 | 全域技能 | role-coder-for-test(§10 修前紅之取法) | 被測模組含模組級可變狀態(本輪之 `logFd` 等)時,修前版各案之結果會互相汙染(前案之設定殘留使後案假紅或假綠),修前紅宜**逐案隔離**:以 `--dry-run --reporter json` 列出全部案名,逐案以獨立行程 `--fgrep <完整案名>` 執行並彙整.建議收錄此逐案執行器之寫法(約 40 行)於技能之 references,供各套件取用,而非各自重寫 | 本輪逐案隔離執行修前版 30 案(執行器為暫存腳本,未入專案);技能 §10 第 4 點與 `references/pre-red-baseline.md` 現未載此作法 |
| 2026-12-06 | 自有套件 | w-batch(本套件) | 元素層級之型別檢測(要求每個元素為物件)未加:現行定義為元素非物件或 `prog` 無效時記入 `invalid prog`、不使整體 reject(R5 刻意不做)。若使用端希望元素無效即整體 reject(與形狀檢測同一固定訊息或另訂訊息),屬另一項行為改變,待使用者裁示 | `sgud/rule/rulebook.md` R5 第 3 點與「刻意不做」;`test/unit-WBatch.test.mjs`「設定檔內容為合法之非空陣列照常執行…」案 |
| 2026-12-19 | 自有套件 | w-batch(本套件) | 處置 2026-12-06 第一列(同秒 log 覆寫):已修,同名改加序號 `_2`…`_1000`、不覆蓋(晚於 1.0.90) | `sgud/rule/rulebook.md` R6;`test/unit-WBatch.test.mjs` 之 R6 各案 |
| 2026-12-19 | 全域技能 | role-coder-for-validate(改動行之機械變異檢查) | 被測碼會寫檔時,變異體可把輸出寫到測試夾具之外(套件根目錄),工具只還原原始碼、不清副作用亦不提示;建議技能之變異步驟加「跑完比對 `git status`」,主控之變異工具可於跑前跑後比對未追蹤檔並列出 | 本輪跑完後套件根目錄多出 37 個 `.log` 與 1 個資料夾(修改時間皆在該次執行時段) |
| 2026-12-26 | 自有套件 | w-batch(本套件) | #6 低。現象:Windows 上 `settings.logFd` 之路徑有名稱以點或半形空白結尾、或為不帶副檔名之保留名(如 `nul`)者,wsemi 1.9.128 起建立資料夾之函數拒收,故全部工作執行完畢才於主控台報 log 寫不出,該次沒有 log。建議作法:啟動時於 `chkLogFd` 先檢查名稱,不合即以固定訊息拒絕,先於任何工作之執行(與既有檔案之拒絕同處);判準須與 wsemi 建立類函數相同,不得多拒 `con.txt` 類 | `src/WBatch.mjs` 之 `chkLogFd`;`test/unit-WBatch.test.mjs` 之 Windows `logFd` 名稱案 |
| 2026-12-29 | 自有套件 | wsemi(`execProcess`) | #7 中。現象:所起程式之標準輸入一直開著,讀標準輸入至結尾之程式會永遠等待,呼叫端無從告知「沒有輸入」。建議作法:加一個選項,可關閉或忽略標準輸入(預設維持現狀)。`execCli` 雖會關閉標準輸入,但沒有輸出編碼選項、輸出有上限、時限不能取消,不能代替。採用後本套件即可去除 R8 之已知限制 | `sgud/rule/rulebook.md` R8〈已知限制〉;`test/unit-WBatch.test.mjs` 之 timeout 案(以時限結束讀標準輸入之程式) |
| 2026-12-29 | 自有套件 | wsemi(錯誤轉文字) | #8 低。現象:沒有一個對外函數能把任意錯誤值轉成「有系統錯誤碼者為固定詞彙加錯誤碼、其餘為其訊息」之文字:`getErrorMessage` 對 Node 原生錯誤回含路徑之原訊息,`getDiagBriefErr` 之 `format: 'error'` 對無碼者只回 `operation failed`,合於此語意之 `_fsErrMsg` 為內部模組。使用端須自行組合兩者。建議作法:`getErrorMessage` 加一個選項,帶系統錯誤碼者改回固定詞彙 | `src/WBatch.mjs` 之 `getRejectText`;`test/unit-WBatch.test.mjs` 之「reject 之值為 Error 時 error log 記其錯誤訊息」案 |
| 2026-12-29 | 全域技能 | role-handler-for-command-windows(§2.5) | #9 低。現象:對 CRLF 檔執行 `eslint --fix`,由換行類規則新增之行為 LF,該檔成為混合行尾,`git diff` 看不出。建議於 §2.5 所列〈做完後須比對行尾〉之動作加入 `eslint --fix` | 本輪對測試檔執行後,`git ls-files --eol` 由 `w/crlf` 變為 `w/mixed`,已轉回 |
| 2026-12-30 | 自有套件 | w-batch(本套件) | 處置 #7:wsemi 1.9.130 之 `execProcess` 於啟動後立即關閉標準輸入(不設選項),讀標準輸入至結尾之程式不再無限等待;R8 之已知限制去除,改列為規則(晚於 1.0.98) | `sgud/rule/rulebook.md` R8 第 7 點;`test/unit-WBatch.test.mjs` 之「讀標準輸入至結尾之程式」案 |
| 2026-12-30 | 自有套件 | w-batch(本套件) | 處置 #8:wsemi 1.9.130 之 `getErrorMessage` 增 `useCodeMsg`,`getRejectText` 改用之,不再自行組合兩個函數 | `src/WBatch.mjs` 之 `getRejectText` |
