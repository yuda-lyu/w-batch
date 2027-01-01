# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

## wsemi 列舉函數之第 2 參數(2026-11-26,wsemi 1.9.80)

- `w.fsTreeFolder(fd)` 省略第 2 參數:1.9.79 以前只列第 1 層,1.9.80 起窮舉全部層級;給數字拋 `invalid opt: must be an object`.重盤時「省略」之意義前後相反,須逐處判斷本意.
- 本庫 log 檔直接位於 `logFd` 下(`src/WBatch.mjs:177-178`),範例與測試取列舉結果最後一項為 log 檔;改為 `{ levelLimit: 1 }` 以明示層數(此夾具下兩種寫法結果相同).
- 測試執行之 `bin/wbat.exe` 為編譯產物,不隨 wsemi 升版而變;測試通過只證明讀回 log 之測試碼可用,不證明新版 wsemi 已進入 exe.

## 寫 log 失敗使 Promise 懸置與模組級設定殘留(2026-12-06,排程第 951 項③)

- 舊版 `core(inp).then(寫log; pm.resolve).catch(寫log; pm.reject)`:寫 log 在 `.then` 內拋錯時,錯誤落入其後之 `.catch`,該處再寫 log 又拋,`pm` 兩條路皆未走到而永不落定,並另生 unhandledRejection.根因是「工作之成敗」與「寫 log」處於同一條 promise 鏈;改為先 `try { await core }` 取得成敗,寫 log 於其後且不拋錯.
- 舊版以「`logFd` 為既有檔案」可重現;新版因入口檢測先拒,**同一路徑已無法重現執行期寫 log 失敗**.要測執行期失敗,須讓 `logFd` 在入口檢測之後才變為檔案:①工作項(`node -e` 寫檔)於執行中建立該檔;②讀取設定項時觸發之 Proxy 陷阱先建檔再拋錯(使錯誤路徑之寫 log 失敗,且不依賴實作之同步或非同步時序);③`logFd` 之祖先為既有檔案(入口檢測只判 `logFd` 本身);④`logFd` 含 NUL.
- log 檔名之時間只到秒(`now2strp()`),同一秒內第二個 log 會覆蓋同名檔:以「檔案數」判斷第二次呼叫有無寫 log 會假綠(舊版殘留之寫入蓋掉同名檔,數量仍為 1);改以 `console.log` 之 `output <type> to:` 行計次.
- `pmSeries` 對陣列與一般物件皆可迭代(物件取其值),設定檔若寫成物件亦可運作;改為先掃描設定項再執行工作項時,兩段皆以 `pmSeries` 迭代以保留此語意,不自寫迴圈(`_pmReadItems` 為 wsemi 內部模組,不可引用).
- `console.error` 之回報不帶路徑,與成功時之 `output ... to: <絕對路徑>` 不同,要路徑時自行另印.不帶路徑者是因 wsemi 之 fs 系函數回傳之 `error` 已改為固定詞彙(`operation failed (code ENOENT)`),**不是** `getErrorMessage` 遮蔽:直接給它 Node 原生錯誤,得到的仍是含路徑之原訊息(2026-12-29 實測更正).要由原生錯誤取不含路徑之文字,用 `getDiagBriefErr(err, { format: 'error' }).message`;其只認白名單內之錯誤碼,無碼者只得 `operation failed`,故先看有無 `code` 再決定用何者.
- `fsWriteText` 自建上層資料夾,失敗回 `{ error }` 不拋錯;舊版之 `fsIsFolder`＋`fsCreateFolder` 前置已不需要(其回傳值原本也被忽略).
- 敵意輸入之案(已撤銷之 Proxy 作為設定項)是目前唯一能令 `core` 拋錯而取得設定之路徑:設定檔／陣列之合法輸入下 `execProcess` 之失敗皆就地收進 `msg`.

## 設定檔內容之形狀檢測(2026-12-06,排程第 951 項③續)

- 舊版只對**行內**輸入以 `isearr` 檢測;設定檔讀入後不檢,直接交 `pmSeries`:`[]`、`{}` 得 resolve(只有 `finish at`)、`[null]`/`['']`/`[{}]` 得 resolve 並記 `invalid prog`、以鍵對應各項之物件映射(`pmSeries` 對一般物件取其值迭代)**會真的執行各項**、字串/數字/`null`/布林得 `pmSeries` 之 `invalid rs: must be an array or an object`.統一為 `core` 單一位置之 `isearr(s)`.
- wsemi `isearr` 把「只含一個空元素之陣列」(`[null]`、`['']`、`[{}]`、`[undefined]`、`[[]]`、`[NaN]`)當空陣列,故這幾種形狀行內與設定檔一律拒;兩個以上元素(如 `[1,'a']`)不論元素為何皆為有效陣列,元素層級之無效由 `invalid prog` 記錄.
- 讀檔與解析之失敗訊息(`input path is not file`、JSON5 解析錯誤)先於形狀檢測,不併入同一固定訊息.

## 連結、同秒 log 與命令列離開碼(2026-12-19,排程第 1367 項)

- Windows 未開開發人員模式且未提權時建檔案符號連結得 `EPERM`;以 junction 指向檔案者 `statSync` 得 `ENOENT`,不能代替.測 `followLink` 之接線改以 `fs.lstatSync` 替身令某檔呈現為連結(wsemi `fsIsFile` 由內建 `fs` 之屬性取函式,替身可及).
- 不覆蓋之寫檔用 wsemi `fsCreateFile`(排他建立),同名回固定訊息 `invalid fp: must not already exist`(wsemi 1.9.128 起為帶 `code: 'EEXIST'` 之 Error,判別一律看 `code`,不比對文字);「先 `existsSync` 再寫」擋不住他行程.
- `dist/compile.iife.js` 不能直接以 node 執行(以 `path`、`fs`、`child_process` 全域變數呼叫自身);sea 之進入點是 `toolg/assignNodePks.mjs` 改寫出之 `dist/wbat.iife.js`.要驗 exe 行為時於 `./tmp/` 比照三支 `toolg` 腳本建置,不動 `dist/`、`bin/`.
- 以固定時鐘(替換 `Date`)使多次呼叫落於同一秒,較依賴實際時間穩定.
- 機械變異檢查可用 `--inproc` 者限不起子行程之測試;本套件兩個測試檔皆起子行程,會自動退回逐行程模式(每項約 10 秒),估時以此計.
- 機械變異檢查跑完後須看 `git status`:變異使寫入位置改變(資料夾前綴成空字串、無效 `logFd` 被放行)時,測試會把 log 寫進套件根目錄,工具只還原原始碼.

## 以 `fsChkFileTarget` 檢測 log 資料夾(2026-12-31,wsemi 1.9.132)

- `fsChkFileTarget` 判定的是檔案路徑:要知道資料夾可否寫入,給它該夾內之一個檔名.檔名不可取 log 檔之樣式(`error-<14 碼數字>.log`):測試以 `fs` 替身記錄碰過之 log 檔名,檢測所用者若同樣式,`R6` 之 6 案轉紅.現用 `w-batch-check.log`.
- 上層為檔案、名稱不合之 `logFd` 已於入口拒絕,不能再用來造執行期之寫檔失敗.可用者:讀取設定時才把 `logFd` 變為檔案之 Proxy,或由工作項於執行中建立同名檔.
- 非 Windows 系統對 `<檔案>/` 查詢狀態得 `ENOTDIR`,`fsChkFileTarget` 往上找時會略過該檔案,`<檔案>//<子夾>` 因此放行(回饋 #10);先把連續之分隔字元併為一個即無此情形.
- 分隔字元併為一個之後,「結尾已有分隔字元就不補」這個判斷只影響整串皆為分隔字元之 `logFd`(`\`、`\\`、`/`):測試清單不含這幾種時,改壞該判斷不會有案轉紅.

## 相對 `logFd` 與工作目錄於呼叫當下定案(2027-01-01)

- log 在全部工作跑完才寫,相對之 `logFd` 原依寫入當時之工作目錄;各程式也依各自啟動當時者.兩者皆於 `WBatch()` 入口定案.
- `logFd` 不能用 `path.resolve` 定案:它以字面化簡 `..`,遇連結指到另一處(R3 第 1-2 點已禁止 `path.join`).只對基準(`.`、`D:`、`\`)呼叫 `path.resolve`,使用端給的部分原樣相接.
- 設定檔讀取改為同步函數,使「呼叫當下讀完」不依賴 `async` 函數在第一個 `await` 之前同步執行之細節.
- 新舊行為對拍時,同一秒內對同一夾之兩次寫 log 序號遞增(R6 之 `seqLog` 各模組實例分開),看似行為差異;每次執行前等逾 1 秒即消.
- 工作目錄為行程層級狀態:測試以子行程呼叫後立即 `process.chdir`,轉換函數之 posix 語意以注入 `path.posix` 與替換 `process.cwd` 驗.
- 對路徑接合處做機械變異時,「少了分隔字元」之變異會讓測試寫到套件根旁之同層夾(名稱為套件根名接上相對路徑首段),變異工具只檢查套件之內:跑完要看套件上層有沒有多出項目.
- 新舊對拍不放磁碟根之 `logFd`:它是真的寫.

## 依賴改用新的 Node 內建模組時之建置(2027-01-01)

- `wbat.exe` 之來源為 iife 產物,Node 內建模組不打包,須逐一列名:`toolg/gDistRollup.mjs` 兩段之 `globals` 與 `external`,以及 `toolg/assignNodePks.mjs` 之 `require` 改寫,三處同時加.漏列者打包時即報 `WPT_BUILTIN_UNAVAILABLE` 而停止;`assignNodePks.mjs` 漏加者由讀碼推得:打包通過而 exe 執行時找不到該全域變數.
- 觸發者可以是依賴之新版而非本套件之改動(wsemi 1.9.135 之 `execProcess` 多用 `os`):升級依賴後,即使 `src/` 未改,也先跑一次 `node toolg/gDistRollup.mjs` 再發布.
- 確認方式:`dist/wbat.iife.js` 結尾之呼叫引數全部為 `require(...)`,再以編譯出之 exe 跑 `test/WBatch.test.mjs`.
