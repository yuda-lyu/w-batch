import path from 'path'
import fs from 'fs'
import JSON5 from 'json5'
import get from 'lodash-es/get.js'
import isearr from 'wsemi/src/isearr.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsCreateFile from 'wsemi/src/fsCreateFile.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import now2str from 'wsemi/src/now2str.mjs'
import now2strp from 'wsemi/src/now2strp.mjs'
import strright from 'wsemi/src/strright.mjs'
import o2j from 'wsemi/src/o2j.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'


async function readSetting(fpSetting) {

    //check, 連結以其所指判定
    if (!fsIsFile(fpSetting, { followLink: true })) {
        return Promise.reject('input path is not file')
    }

    //read
    let c = ''
    try {
        c = fs.readFileSync(fpSetting, 'utf8')
    }
    catch (err) {
        return Promise.reject(err)
    }

    //parse, 解析錯誤之訊息只帶行列, 不帶檔案內容(內容可能含密碼)
    let r = null
    try {
        r = JSON5.parse(c)
    }
    catch (err) {
        return Promise.reject(new Error(`invalid inp: must be a valid JSON5 file (line ${err.lineNumber}, column ${err.columnNumber})`))
    }

    return r
}


/**
 * 背景執行程序
 *
 * 輸入為由設定項與工作項組成之陣列(或內容為此陣列之JSON5設定檔路徑字串)，先依序處理全部設定項，再依序執行全部工作項(循序，一項完成才執行下一項)。
 * 設定檔之內容與行內陣列走同一檢測(單一位置，先於任何設定之套用與工作之執行)：須為非空陣列，空陣列、僅含空元素之單項陣列(如[null]、[''])、非陣列之值(物件含空物件與以鍵對應各項之物件映射、字串、數字、null、布林)皆為無效，整體以同一固定訊息'input is not a string for path of json file or not an array for settings' reject；元素層級之無效(非物件、prog無效)不使整體reject，記入'invalid prog'。
 * 設定項為{ settings: { logFd, logWhenSuccess, logWhenError } }，工作項為{ prog, args }，prog為非空字串之程式名稱，args為字串或字串陣列，執行失敗之工作項以錯誤文字記入回傳訊息而不使整體失敗，無效之prog(非非空字串)記入'invalid prog'。
 * 設定每次呼叫各自持有，前次呼叫之設定不會殘留至下次，同時進行之多次呼叫亦不互相影響；未給設定者取預設(不寫log)。
 * 設定項之logFd為寫入目標，給了(非undefined與null)即須為非空字串、不含NUL字元且不得為既有之檔案，否則整體reject固定訊息(不帶輸入值)，且先於任何工作之執行(含置於工作項之後之設定項)。logFd之相對路徑以執行時之工作目錄為基準(由排程呼叫時常為系統資料夾，故建議給絕對路徑)。設定檔路徑與logFd為連結者以其所指判定。
 * log檔名為'<success|error>-<年月日時分秒>.log'，不覆蓋既有之檔案：同名檔已存在(如同一秒內之第二次寫入)者依序改為'<類型>-<年月日時分秒>_2.log'、'_3.log'，至'_1000.log'皆已存在則視為寫log失敗。
 * logWhenSuccess、logWhenError給了而非布林者視為未給(沿用前一設定項之值或預設)。
 * 寫log之失敗(如logFd於執行期間變為檔案、無寫入權限)與工作之成敗分開：工作已執行完畢，故失敗不改變回傳或reject之內容，不使Promise懸置，只以console.error回報'failed to output <類型>: <原因>'(回報本身拋錯亦不外拋)；寫入成功時以console.log印出'output <類型> to: <絕對路徑>'。
 * 呼叫因設定無效(如logFd無效)而reject時，若在其之前已套用有效之logFd且logWhenError不為false，該次reject仍會寫error log至該前一設定項之資料夾。
 *
 * @class
 * @param {Array|String} inp 輸入設定陣列或設定檔名稱字串
 * @param {Object} [inp[].settings] 設定項，內含鍵logFd(寫入log之資料夾路徑，預設不寫log，不存在時自動建立)、logWhenSuccess(布林，成功時是否寫log，預設false)、logWhenError(布林，失敗時是否寫log，預設true)
 * @param {String} [inp[].prog] 工作項，執行之程式名稱
 * @param {String|Array} [inp[].args] 工作項，執行之參數，字串視為單一參數，多參數須給陣列
 * @returns {Promise} 回傳Promise，revolve回傳成功訊息(陣列，依序為各工作項之輸出與結尾'finish at ...'之完成時間)，reject回傳錯誤訊息(輸入或設定檔內容之形狀無效、設定檔無法讀取或解析、logFd無效等)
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
        logFd: '', //預設不寫log, 若由排程呼叫且不給logFd絕對路徑時, 相對路徑之基準是執行時之工作目錄(如C:\Windows\system32)
        logWhenSuccess: false,
        logWhenError: true,
    }

    function chkLogFd(v) {

        //logFd是寫入目標, 給了而無效即拒絕(不改用預設, 見輸入參數之檢測機制之安全相關opt), 訊息不帶輸入值
        let msgErr = chkPath(v, 'settings.logFd')
        if (msgErr !== '') {
            return msgErr
        }

        //既有之檔案不可能作為資料夾使用, 先拒絕, 避免工作執行完畢才發現寫不出log; 連結以其所指判定
        if (fsIsFile(v, { followLink: true })) {
            return 'invalid settings.logFd: must be a folder path, not an existing file'
        }

        return ''
    }

    async function core(inp) {

        //s, 設定檔路徑字串先讀入其內容, 行內輸入即其本身
        let s = inp
        if (isestr(inp)) {
            s = await readSetting(inp)
        }

        //check, 單一位置: 無論來自行內或設定檔, 皆須為非空陣列, 不符以同一固定訊息拒絕, 先於任何設定之套用與工作之執行
        if (!isearr(s)) {
            return Promise.reject('input is not a string for path of json file or not an array for settings')
        }

        //msg
        let msg = []
        try {

            //settings, 先循序掃描全部項目: 設定項套用至cfg並檢測logFd(無效即拒絕), 工作項留待其後執行, 使檢測先於任何工作之執行(含置於工作項之後之設定項)
            let vs = []
            await pmSeries(s, async (v) => {

                //settings
                let settings = get(v, 'settings', null)
                if (settings === null) {
                    vs.push(v)
                    return
                }

                //logFd
                let _logFd = get(settings, 'logFd', null)
                if (_logFd !== null) {
                    let msgErr = chkLogFd(_logFd)
                    if (msgErr !== '') {
                        return Promise.reject(msgErr)
                    }
                    cfg.logFd = _logFd
                }

                //logWhenSuccess
                let _logWhenSuccess = get(settings, 'logWhenSuccess', null)
                if (isbol(_logWhenSuccess)) {
                    cfg.logWhenSuccess = _logWhenSuccess
                }

                //logWhenError
                let _logWhenError = get(settings, 'logWhenError', null)
                if (isbol(_logWhenError)) {
                    cfg.logWhenError = _logWhenError
                }

            })

            //pmSeries, 需循序操作
            await pmSeries(vs, async (v) => {

                //prog
                let prog = get(v, 'prog', '')
                if (!isestr(prog)) {
                    msg.push('invalid prog')
                    return
                }

                //args
                let args = get(v, 'args', [])
                if (isestr(args)) {
                    args = [args] //為單參數之指令字串時才能自動轉陣列, 若為多參數之指令字串得要切分成陣列
                }

                //execProcess
                await execProcess(prog, args)
                    .then((res) => {
                        // console.log('res', res)
                        msg.push(res)
                    })
                    .catch((err) => {
                        // console.log('err', err)
                        msg.push(err.toString())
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
            let fd = cfg.logFd
            if (strright(fd, 1) !== path.sep) {
                fd += path.sep
            }

            //ts, c
            let ts = now2strp()
            let c = o2j(msg, true)

            //write, 以排他方式建立(自動建立上層資料夾, 失敗時回傳error而不拋錯), 同名檔已存在(同一秒內之前次寫入, 含他行程者)改用下一序號, 不覆蓋
            let fn = ''
            let r = null
            for (let i = 1; i <= 1000; i++) {
                fn = `${fd}${type}-${ts}${i === 1 ? '' : `_${i}`}.log`
                r = fsCreateFile(fn, c)
                if (r.error !== 'invalid fp: must not already exist') {
                    break
                }
            }
            if (r.error) {
                bErr = true
                errTemp = r.error
            }
            else {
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
