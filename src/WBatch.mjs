import path from 'path'
import fs from 'fs'
import JSON5 from 'json5'
import get from 'lodash-es/get.js'
import isearr from 'wsemi/src/isearr.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsChkFileTarget from 'wsemi/src/fsChkFileTarget.mjs'
import fsCreateFile from 'wsemi/src/fsCreateFile.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import now2str from 'wsemi/src/now2str.mjs'
import now2strp from 'wsemi/src/now2strp.mjs'
import strright from 'wsemi/src/strright.mjs'
import o2j from 'wsemi/src/o2j.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'
import toAbsFd from './toAbsFd.mjs'


//seqLog, { ts, kp }, 同一行程於最近一秒內各<類型與資料夾>上次寫入之log序號, 供同一秒之下一次由其後一號起試; 換秒即重建而不累積, 不覆蓋仍由獨占建立保證
let seqLog = {}


//readSetting, 同步讀入設定檔(失敗即拋出): 使設定檔之內容與其內之相對路徑皆於呼叫當下處理完, 其間沒有等待
function readSetting(fpSetting) {

    //check, 連結以其所指判定
    if (!fsIsFile(fpSetting, { followLink: true })) {
        throw 'input path is not file' // eslint-disable-line no-throw-literal
    }

    //read
    let c = ''
    try {
        c = fs.readFileSync(fpSetting, 'utf8')
    }
    catch (err) {
        //訊息只帶系統錯誤碼, 不帶路徑; 錯誤碼另存於code供程式判讀
        let code = err.code
        throw Object.assign(new Error(`failed to read the settings file (code ${code})`), { code })
    }

    //parse, 解析錯誤之訊息只帶行列, 不帶檔案內容(內容可能含密碼)
    let r = null
    try {
        r = JSON5.parse(c)
    }
    catch (err) {
        throw new Error(`invalid inp: must be a valid JSON5 file (line ${err.lineNumber}, column ${err.columnNumber})`)
    }

    return r
}


//getFdPre, log檔路徑之前段(logFd補上結尾之分隔字元), 入口之檢測與寫log共用, 使所檢測者即所寫入者
//  連續之分隔字元併為一個(起首者除外, 其為網路共用或命名空間之前綴): 非Windows之系統對'<檔案>/'查詢狀態會失敗, 逐層往上找既存項目時會略過該檔案
//  不用path.join或path.resolve: 其以字面化簡'..', 遇連結時會指到另一處; 反斜線只於Windows為分隔字元
function getFdPre(fd) {
    if (strright(fd, 1) !== path.sep) {
        fd += path.sep
    }
    return fd.replace(path.sep === '/' ? /([^/])\/{2,}/g : /([^\\/])[\\/]{2,}/g, (m, c) => `${c}${path.sep}`)
}


//readArgs, 將args讀為快照: 字串(含空字串)為單一參數, 陣列複製其元素, 其餘原樣交由execProcess回報無效; 讀取拋錯者取null, 同由execProcess回報無效
function readArgs(args) {
    if (isstr(args)) {
        return [args] //為單參數之指令字串時才能自動轉陣列, 若為多參數之指令字串得要切分成陣列
    }
    try {
        return Array.isArray(args) ? [...args] : args
    }
    catch (err) {
        return null
    }
}


//getRunErr, 工作項執行失敗之文字, 無法啟動者另加一行說明是找不到或不能直接執行
function getRunErr(err) {
    let c = err.toString()
    let hint = '(on Windows, .bat and .cmd files such as npm must be run with cmd /c)'
    if (c.startsWith('spawn[ENOENT]:')) {
        return `${c}\nprogram not found ${hint}`
    }
    if (/^spawn\[(EINVAL|EFTYPE|EACCES)\]:/.test(c)) {
        return `${c}\nprogram cannot be run directly ${hint}`
    }
    return c
}


//getRejectText, reject之值轉error log之文字: 字串照舊, 其餘取其錯誤訊息而不含堆疊; 帶系統或Node錯誤碼者其原訊息可能含路徑, 改取固定詞彙加錯誤碼
function getRejectText(v) {
    if (isstr(v)) {
        return v
    }
    return getErrorMessage(v, { useCodeMsg: true })
}


/**
 * 背景執行程序
 *
 * 輸入為由設定項與工作項組成之陣列(或內容為此陣列之JSON5設定檔路徑字串)，先依序處理全部設定項，再依序執行全部工作項(循序，一項完成才執行下一項)。
 * 設定檔之內容與行內陣列走同一檢測(單一位置，先於任何設定之套用與工作之執行)：須為非空陣列，空陣列、僅含空元素之單項陣列(如[null]、[''])、非陣列之值(物件含空物件與以鍵對應各項之物件映射、字串、數字、null、布林)皆為無效，整體以同一固定訊息'input is not a string for path of json file or not an array for settings' reject；元素層級之無效(非物件、prog無效)不使整體reject，記入'invalid prog'。設定檔無法讀取時以Error reject，訊息為'failed to read the settings file (code <錯誤碼>)'(不帶路徑，錯誤碼另存於code)。
 * 設定項為{ settings: { logFd, logWhenSuccess, logWhenError } }，工作項為{ prog, args, codeCmd, timeout }，prog為非空字串之程式名稱，args為字串或字串陣列，執行失敗之工作項以錯誤文字記入回傳訊息而不使整體失敗，無效之prog(非非空字串)記入'invalid prog'。
 * 給了(非undefined與null)settings之元素為設定項，settings非一般物件(類別實例、陣列、函數等皆非)、或同一元素另給了prog者為設定錯誤，整體reject固定訊息'invalid inp[<索引>].settings: must be an object'或'invalid inp[<索引>]: must not have both settings and prog'(不帶輸入值)，且先於任何工作之執行。
 * 行內之inp與設定檔皆於呼叫當下讀完(每鍵只讀一次)，其後對inp與其元素或設定檔之修改不影響本次執行。
 * 程式不經shell執行，無法啟動者之文字為'spawn[<錯誤碼>]:'起首；找不到(錯誤碼ENOENT)與不能直接執行(錯誤碼EACCES、EFTYPE、EINVAL)兩類另有末行說明(program not found、program cannot be run directly)，其餘錯誤碼沒有末行說明；Windows之.bat、.cmd(含npm)不能直接執行，須以prog為'cmd'、args為['/c', 'call', <檔案>, ...]呼叫。
 * 程式得不到輸入：其標準輸入於啟動後立即關閉，讀標準輸入至結尾才結束之程式得以正常結束。其餘可能不結束之程式須給timeout，否則一直等待。
 * 設定每次呼叫各自持有，前次呼叫之設定不會殘留至下次，同時進行之多次呼叫亦不互相影響；未給設定者取預設(不寫log)。
 * 設定項之logFd為寫入目標，給了(非undefined與null)即須為非空字串、不含NUL字元，且其內可寫入log檔(判定同wsemi之fsChkFileTarget：本身與其上層皆不得為既有之檔案或所指不存在之連結，不得有純空白之段；Windows另不得有以點或空白結尾之段、不含副檔名之保留名如nul與con，以及<>:"|?*與控制字元)，否則整體reject固定訊息('invalid settings.logFd: '起首，不帶輸入值)，且先於任何工作之執行(含置於工作項之後之設定項)。權限與磁碟空間不在此檢測之內。logFd之相對路徑以呼叫當下之工作目錄為基準(由排程呼叫時常為系統資料夾，故建議給絕對路徑)，各工作項之程式亦於呼叫當下之工作目錄執行(prog與args之相對路徑依之)；執行期間呼叫端切換工作目錄不影響兩者。設定檔路徑與logFd為連結者以其所指判定。
 * log檔名為'<success|error>-<年月日時分秒>.log'，不覆蓋既有之檔案：同名檔已存在者依序改為'<類型>-<年月日時分秒>_2.log'、'_3.log'，至'_1000.log'皆已存在則視為寫log失敗。同一行程於同一秒內對同一資料夾再寫同類型者，由自己上次所用之後一號起試，其間被刪除之較小號不再使用。
 * logWhenSuccess、logWhenError給了而非布林者視為未給(沿用前一設定項之值或預設)。
 * 寫log之失敗(如logFd於執行期間變為檔案、無寫入權限、磁碟空間不足)與工作之成敗分開：工作已執行完畢，故失敗不改變回傳或reject之內容，不使Promise懸置，只以console.error回報'failed to output <類型>: <原因>'(回報本身拋錯亦不外拋)；寫入成功時以console.log印出'output <類型> to: <絕對路徑>'。
 * 呼叫因設定無效(如logFd無效)而reject時，若在其之前已套用有效之logFd且logWhenError不為false(含被拒之設定項本身所給者)，該次reject仍會寫error log至該前一設定項之資料夾。
 * error log之內容為reject之文字，reject之值非字串(如Error)者取其錯誤訊息，不含堆疊；帶系統錯誤碼者只寫'operation failed (code <錯誤碼>)'，不含路徑。
 *
 * @class
 * @param {Array|String} inp 輸入設定陣列或設定檔名稱字串
 * @param {Object} [inp[].settings] 設定項，須為一般物件，內含鍵logFd(寫入log之資料夾路徑，預設不寫log，不存在時自動建立)、logWhenSuccess(布林，成功時是否寫log，預設false)、logWhenError(布林，失敗時是否寫log，預設true)
 * @param {String} [inp[].prog] 工作項，執行之程式名稱
 * @param {String|Array} [inp[].args] 工作項，執行之參數，字串(含空字串)視為單一參數，多參數須給陣列，未給則無參數
 * @param {String} [inp[].codeCmd='auto'] 工作項，程式輸出之編碼，預設'auto'為先以utf-8解碼，遇非utf-8之輸出改用系統字碼頁；可給'utf8'、'big5'、'cp950'等，非非空字串者視為未給，不支援之編碼名稱以utf-8解碼
 * @param {Number|String} [inp[].timeout=null] 工作項，執行時限之毫秒數，須為大於0至2147483647之數字，數字字串亦可(如'5000')，逾時即結束該程式及其子孫程序並以'timeout[<毫秒>ms]:'起首之文字記入回傳訊息，其後之工作項照常執行；未給或其餘之值(含超過2147483647者)不限時，預設null
 * @returns {Promise} 回傳Promise，resolve回傳成功訊息(陣列，依序為各工作項之輸出與結尾'finish at ...'之完成時間)，reject回傳錯誤訊息(輸入或設定檔內容之形狀無效、設定檔無法讀取或解析、logFd無效等)
 * @example
 *
 * let inp = [
 *   {
 *     "settings":{
 *       "logFd":"./testLog",
 *       "logWhenSuccess":true,
 *       "logWhenError":true,
 *     },
 *   },
 *   {
 *     "prog":"node",
 *     "args":"-v",
 *   },
 * ]
 * let msg = await WBatch(inp)
 * console.log('msg', msg)
 *
 */
async function WBatch(inp) {

    //cfg, 本次呼叫專屬之設定, 不使用模組級變數: 前次呼叫之設定不殘留至下次, 同時進行之呼叫亦不互相覆蓋
    let cfg = {
        logFd: '', //預設不寫log, 若由排程呼叫且不給logFd絕對路徑時, 相對路徑之基準是呼叫當下之工作目錄(如C:\Windows\system32)
        logWhenSuccess: false,
        logWhenError: true,
    }

    //cwd, 呼叫當下之工作目錄, 各工作項之程式皆於此執行(等待前面工作項期間呼叫端切換工作目錄者不影響); 取不到者(已被刪除)不指定, 由子行程沿用本行程者
    let cwd
    try {
        cwd = process.cwd()
    }
    catch (err) {}

    function chkLogFd(v) {

        //logFd是寫入目標, 給了而無效即拒絕(不改用預設, 見輸入參數之檢測機制之安全相關opt), 訊息不帶輸入值
        let msgErr = chkPath(v, 'settings.logFd')
        if (msgErr !== '') {
            return msgErr
        }

        //以其內之一個檔案路徑判定可否寫入, 避免工作執行完畢才發現寫不出log; 只查狀態而不建立, 檔名取不會與log檔或其他項目同名者
        return fsChkFileTarget(`${getFdPre(v)}w-batch-check.log`, 'settings.logFd')
    }

    async function core(inp) {

        //s, 設定檔路徑字串先讀入其內容, 行內輸入即其本身
        let s = inp
        if (isestr(inp)) {
            s = readSetting(inp)
        }

        //check, 單一位置: 無論來自行內或設定檔, 皆須為非空陣列, 不符以同一固定訊息拒絕, 先於任何設定之套用與工作之執行
        if (!isearr(s)) {
            return Promise.reject('input is not a string for path of json file or not an array for settings')
        }

        //msg
        let msg = []
        try {

            //readItem, 讀取並檢測單一項目, 回傳錯誤訊息(無則為空字串): 設定項套用至cfg, 工作項讀為快照存入vs
            let vs = []
            let readItem = (v, i) => {

                //settings, prog
                let settings = get(v, 'settings', null)
                let prog = get(v, 'prog', null)

                //工作項, 每鍵只讀一次, 其後執行只用此快照
                if (settings === null) {
                    let args = readArgs(get(v, 'args', []))
                    let codeCmd = get(v, 'codeCmd')
                    let timeout = get(v, 'timeout')
                    vs.push({
                        prog,
                        args,
                        opt: {
                            codeCmd: isestr(codeCmd) ? codeCmd : 'auto', //預設先以utf-8判定, 遇非utf-8之位元組改用系統字碼頁
                            timeout, //未給或無效者由execProcess視為不限時
                            cwd,
                        },
                    })
                    return ''
                }

                //check, 設定錯誤即整次拒絕, 不可靜默略過其內之設定或程式
                if (!isPlainObj(settings)) {
                    return `invalid inp[${i}].settings: must be an object`
                }

                //logFd, logWhenSuccess, logWhenError, 三鍵先全部讀完, 且先套用後兩者再檢測, 使該項被拒時其logWhenError已生效
                let _logFd = get(settings, 'logFd', null)
                let _logWhenSuccess = get(settings, 'logWhenSuccess')
                let _logWhenError = get(settings, 'logWhenError')
                if (isbol(_logWhenSuccess)) {
                    cfg.logWhenSuccess = _logWhenSuccess
                }
                if (isbol(_logWhenError)) {
                    cfg.logWhenError = _logWhenError
                }

                //check
                if (prog !== null) {
                    return `invalid inp[${i}]: must not have both settings and prog`
                }

                //logFd
                if (_logFd !== null) {
                    let msgErr = chkLogFd(_logFd)
                    if (msgErr !== '') {
                        return msgErr
                    }
                    //寫log於工作執行完畢後, 故相對路徑於此(呼叫當下)接上工作目錄
                    cfg.logFd = toAbsFd(getFdPre(_logFd))
                }

                return ''
            }

            //掃描全部項目, 遇無效即停: 先於任何工作之執行(含置於工作項之後之設定項); 行內輸入與設定檔皆於呼叫當下同步讀完, 其後呼叫端之修改不影響本次執行
            let msgErr = ''
            s.some((v, i) => {
                msgErr = readItem(v, i)
                return msgErr !== ''
            })
            if (msgErr !== '') {
                return Promise.reject(msgErr)
            }

            //pmSeries, 需循序操作
            await pmSeries(vs, async ({ prog, args, opt }) => {

                //prog
                if (!isestr(prog)) {
                    msg.push('invalid prog')
                    return
                }

                //execProcess
                await execProcess(prog, args, opt)
                    .then((res) => {
                        // console.log('res', res)
                        msg.push(res)
                    })
                    .catch((err) => {
                        // console.log('err', err)
                        msg.push(getRunErr(err))
                    })

            })

        }
        catch (err) {
            return Promise.reject(err)
        }

        //finish
        let r = `finish at ${now2str()}`
        msg.push(r)

        return msg
    }

    function logMsg(type, msg) {
        if (cfg.logFd === '') {
            return
        }

        //寫log之失敗(含意外拋錯)只回報, 不外拋, 不改變工作之成敗與回傳值
        let bErr = false
        let errTemp = null
        try {

            //fd
            let fd = getFdPre(cfg.logFd)

            //ts, c, 錯誤先轉為文字, 不直接序列化(Error會得到空物件)
            let ts = now2strp()
            let c = o2j(type === 'error' ? getRejectText(msg) : msg, true)

            //start, 本行程於同一秒內已寫過同類型至同資料夾者由其後一號起試, 至多由上限起試
            if (seqLog.ts !== ts) {
                seqLog = { ts, kp: new Map() }
            }
            let key = `${type}|${path.resolve(fd)}`
            let start = Math.min((seqLog.kp.get(key) || 0) + 1, 1000)

            //write, 以排他方式建立(自動建立上層資料夾, 失敗時回傳error而不拋錯), 同名檔已存在(同一秒內之前次寫入, 含他行程者)改用下一序號, 不覆蓋
            let fn = ''
            let r = null
            let i = start
            for (; i <= 1000; i++) {
                fn = `${fd}${type}-${ts}${i === 1 ? '' : `_${i}`}.log`
                r = fsCreateFile(fn, c)
                if (get(r.error, 'code') !== 'EEXIST') {
                    break
                }
            }
            if (r.error) {
                bErr = true
                errTemp = r.error
            }
            else {
                seqLog.kp.set(key, i)
                console.log(`output ${type} to: ${path.resolve(fn)}`)
            }

        }
        catch (err) {
            bErr = true
            errTemp = err
        }

        //report, 回報本身亦不外拋(如console被呼叫端換成會拋錯者)
        if (bErr) {
            try {
                console.error(`failed to output ${type}: ${getErrorMessage(errTemp)}`)
            }
            catch (err) {
                //不處理
            }
        }

    }

    //core, 工作之成敗先於並獨立於寫log: 寫log於其後, 且不拋錯
    let bErr = false
    let r = null
    try {
        r = await core(inp)
    }
    catch (err) {
        bErr = true
        r = err
    }

    //error
    if (bErr) {
        if (cfg.logWhenError) {
            logMsg('error', r)
        }
        return Promise.reject(r)
    }

    //success
    if (cfg.logWhenSuccess) {
        logMsg('success', r)
    }

    return r
}


export default WBatch
