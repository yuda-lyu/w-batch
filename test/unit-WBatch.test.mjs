import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import assert from 'assert'
import JSON5 from 'json5'
import WBatch from '../src/WBatch.mjs'


//本檔直接測 src/WBatch.mjs(不經 bin/wbat.exe), 依規則帳本 R2(寫 log 失敗與工作結果分開)、R3(logFd 入口檢測)、R4(設定每次呼叫各自持有)
//外部程式固定用 node(必在 PATH), 夾具一律在 test/_tmp/unit-WBatch/<案名>/, 測完即刪


let FX = path.resolve('test/_tmp/unit-WBatch')
let GUARD_MS = 15000 //防懸置上限: 舊版之 Promise 永不落定, 以此上限轉為明確之紅燈, 不靠 mocha 之 180 秒逾時
let seq = 0


function mkdir(name) {
    seq += 1
    let fd = path.join(FX, `${name}-${seq}`)
    fs.rmSync(fd, { recursive: true, force: true })
    fs.mkdirSync(fd, { recursive: true })
    return fd
}


function listLogs(fd) {
    //夾具資料夾不存在時回空陣列(用於斷言「沒有建立資料夾或檔案」)
    if (!fs.existsSync(fd)) {
        return []
    }
    return fs.readdirSync(fd).sort()
}


//等落定(防懸置): 回 { state: 'resolved'|'rejected'|'pending', value|reason }
async function settle(pm) {
    let timer = null
    let guard = new Promise((resolve) => {
        timer = setTimeout(() => {
            resolve({ state: 'pending' })
        }, GUARD_MS)
    })
    let pmr = Promise.resolve(pm).then(
        (value) => {
            return { state: 'resolved', value }
        },
        (reason) => {
            return { state: 'rejected', reason }
        }
    )
    let r = await Promise.race([pmr, guard])
    clearTimeout(timer)
    return r
}


async function yieldLoop() {
    //讓出事件迴圈兩輪, 使 unhandledRejection 有機會送達(§10: mocha 不把案內之 unhandledRejection 判為失敗, 須自行收集)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
}


//收集 unhandledRejection 與 console.error 輸出, 回傳 { run, unhandled, errs, restore }
function watch() {
    let unhandled = []
    let errs = []
    let logs = []
    let onUnhandled = (reason) => {
        unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    let oriError = console.error
    let oriLog = console.log
    console.error = (...args) => {
        errs.push(args.map((v) => String(v)).join(' '))
    }
    console.log = (...args) => {
        logs.push(args.map((v) => String(v)).join(' '))
    }
    let restore = () => {
        process.off('unhandledRejection', onUnhandled)
        console.error = oriError
        console.log = oriLog
    }
    return { unhandled, errs, logs, restore }
}


//以 node 子行程寫出標記檔, 證明該項工作確實被執行(入口檢測須先於任何副作用)
function progMark(fpMark) {
    return { prog: 'node', args: ['-e', `require('fs').writeFileSync(${JSON.stringify(fpMark)}, 'ran')`] }
}


//以 node 子行程在 fpTarget 建立一個檔案, 用於「入口檢測通過後, logFd 於工作執行中才變為檔案」之執行期寫 log 失敗
function progMakeFile(fpTarget) {
    return { prog: 'node', args: ['-e', `require('fs').writeFileSync(${JSON.stringify(fpTarget)}, 'x')`] }
}


//取一個已撤銷之 Proxy 作為設定項(讀取即拋 TypeError), 用於觸發 core 之 reject(JSON 輸入不會產生此類項目, 僅陣列輸入可給)
function revoked() {
    let { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    return proxy
}


//固定時鐘: 其後之 new Date() 與 Date.now() 回同一時刻, 使多次呼叫之 log 落在同一秒; 回傳還原函數
let TS = '20261219123456' //固定時刻之 log 時間字串(本機時區)
function freezeClock() {
    let OD = globalThis.Date
    let t = new OD(2026, 11, 19, 12, 34, 56, 789).getTime()
    globalThis.Date = class extends OD {

        constructor(...args) {
            if (args.length === 0) {
                super(t)
            }
            else {
                super(...args)
            }
        }

        static now() {
            return t
        }

    }
    return () => {
        globalThis.Date = OD
    }
}


//使 fp 於 lstat 之下呈現為連結(statSync 照常跟到檔案本身); 本機建立檔案之符號連結需系統管理員或開發人員模式, 故以替身模擬; 回傳還原函數
function fakeFileLink(fp) {
    let ori = fs.lstatSync
    let target = path.resolve(fp)
    fs.lstatSync = function(p, ...rest) {
        let s = ori.call(fs, p, ...rest)
        if (typeof p === 'string' && path.resolve(p) === target) {
            s.isFile = () => false
            s.isSymbolicLink = () => true
        }
        return s
    }
    return () => {
        fs.lstatSync = ori
    }
}


//印出指定字串之工作項, 供辨認 log 內容出自哪一次呼叫
function progEcho(s) {
    return { prog: 'node', args: ['-e', `console.log(${JSON.stringify(s)})`] }
}


//讀 log 檔之第 1 項(工作項之輸出)
function readFirst(fp) {
    return JSON.parse(fs.readFileSync(fp, 'utf8'))[0].trim()
}


describe('WBatch(src)', function() {

    after(function() {
        fs.rmSync(FX, { recursive: true, force: true })
    })

    describe('寫 log 成功(內容與格式不變)', function() {

        it('success log 為 o2j(msg, true) 之縮排 JSON, 檔名 success-<時間>.log, 落於 logFd 下', async function() {
            //spec: 寫 log 成功時之 log 內容與格式不變(R2); 檔名 `${type}-${now2strp()}.log`(R1 規則)
            let fd = mkdir('succ')
            let w = watch()
            let r
            try {
                r = await settle(WBatch([
                    { settings: { logFd: fd, logWhenSuccess: true } },
                    { prog: 'node', args: '-v' },
                ]))
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'resolved', 'WBatch 須 resolve')
            assert.ok(Array.isArray(r.value) && r.value.length === 2, 'msg 須為 2 項(node 輸出與 finish)')
            assert.ok(/^finish at /.test(r.value[1]), '末項須為 finish at')
            let fns = listLogs(fd)
            assert.strict.equal(fns.length, 1)
            assert.ok(/^success-\d+\.log$/.test(fns[0]), 'log 檔名格式')
            let c = fs.readFileSync(path.join(fd, fns[0]), 'utf8')
            assert.strict.equal(c, JSON.stringify(r.value, null, 2)) //內容即 o2j(msg, true)
            assert.ok(w.logs.some((v) => v.startsWith('output success to: ') && v.endsWith(fns[0])), '成功時印出 output success to: <路徑>')
            assert.strict.deepEqual(w.errs, [])
            assert.strict.deepEqual(w.unhandled, [])
        })

        it('logFd 結尾有無分隔字元皆可, 不存在之資料夾自動建立', async function() {
            let fd = mkdir('sep')
            let fd1 = path.join(fd, 'a', 'b') //不存在, 無結尾分隔字元
            let fd2 = path.join(fd, 'c', 'd') + path.sep //不存在, 有結尾分隔字元
            let w = watch()
            try {
                let r1 = await settle(WBatch([{ settings: { logFd: fd1, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                let r2 = await settle(WBatch([{ settings: { logFd: fd2, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                assert.ok(r1.state === 'resolved' && r2.state === 'resolved')
            }
            finally {
                w.restore()
            }
            assert.strict.equal(listLogs(fd1).length, 1)
            assert.strict.equal(listLogs(fd2).length, 1)
        })

        it('寫入之 log 路徑為 <logFd>/<類型>-<時間>.log, 不含重複之分隔字元(logFd 有無結尾分隔字元皆然)', async function() {
            //記錄 fs.writeFileSync 收到之路徑(只記本夾具下之 .log; 其餘照常放行), 驗證交給寫檔之路徑本身
            let fd = mkdir('seppath')
            let fd1 = path.join(fd, 'a')
            let fd2 = path.join(fd, 'b') + path.sep
            let got = []
            let ori = fs.writeFileSync
            fs.writeFileSync = function(fp, ...rest) {
                if (typeof fp === 'string' && fp.includes('seppath') && fp.endsWith('.log')) {
                    got.push(fp)
                }
                return ori.call(fs, fp, ...rest)
            }
            let w = watch()
            try {
                await settle(WBatch([{ settings: { logFd: fd1, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                await settle(WBatch([{ settings: { logFd: fd2, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
            }
            finally {
                w.restore()
                fs.writeFileSync = ori
            }
            assert.strict.equal(got.length, 2)
            for (let fp of got) {
                assert.ok(!/[\\/]{2}/.test(fp), `路徑不得含重複之分隔字元: ${fp}`)
                assert.ok(/[\\/](success-\d+\.log)$/.test(fp), '檔名為 success-<時間>.log')
            }
            assert.strict.equal(path.dirname(got[0]), fd1)
            assert.strict.equal(path.dirname(got[1]), path.join(fd, 'b'))
        })

        it('logWhenSuccess 預設 false: 成功時不寫 log; logFd 為相對路徑時依 cwd 解析', async function() {
            let fd = mkdir('def')
            let rel = path.relative(process.cwd(), fd)
            assert.ok(!path.isAbsolute(rel), '前提: 相對路徑')
            let w = watch()
            try {
                let r = await settle(WBatch([{ settings: { logFd: rel } }, { prog: 'node', args: '-v' }]))
                assert.ok(r.state === 'resolved')
                assert.strict.deepEqual(listLogs(fd), []) //預設不寫
                let r2 = await settle(WBatch([{ settings: { logFd: rel, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                assert.ok(r2.state === 'resolved')
            }
            finally {
                w.restore()
            }
            assert.strict.equal(listLogs(fd).length, 1) //給 true 才寫, 且落在 cwd 下之相對路徑
            //寫入成功之回報印出絕對路徑(logFd 為相對路徑時亦然)
            let prefix = 'output success to: '
            let line = w.logs.find((v) => v.startsWith(prefix))
            assert.ok(typeof line === 'string', '須印出 output success to')
            assert.ok(path.isAbsolute(line.slice(prefix.length)), '回報之路徑須為絕對路徑')
            assert.strict.equal(line.slice(prefix.length), path.join(fd, listLogs(fd)[0]))
        })

        it('設定檔字串輸入(JSON5)照常運作', async function() {
            let fd = mkdir('file')
            let fp = path.join(fd, 'setting.json')
            let fdLog = path.join(fd, 'logs')
            fs.writeFileSync(fp, `[ // JSON5\n  { settings: { logFd: ${JSON.stringify(fdLog)}, logWhenSuccess: true } },\n  { prog: 'node', args: '-v' },\n]`, 'utf8')
            let w = watch()
            let r
            try {
                r = await settle(WBatch(fp))
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'resolved' && r.value.length === 2)
            assert.strict.equal(listLogs(fdLog).length, 1)
        })

    })

    describe('工作項與設定項之處理(行為不變)', function() {

        it('工作項循序執行(前一項完成才執行下一項), msg 依序為各工作項之輸出與 finish', async function() {
            let fd = mkdir('order')
            let fpOut = path.join(fd, 'out.txt')
            let ap = (s) => ({ prog: 'node', args: ['-e', `require('fs').appendFileSync(${JSON.stringify(fpOut)}, ${JSON.stringify(s)}); console.log(${JSON.stringify(s)})`] })
            let r = await settle(WBatch([ap('a'), ap('b'), ap('c')]))
            assert.ok(r.state === 'resolved')
            assert.strict.equal(fs.readFileSync(fpOut, 'utf8'), 'abc')
            assert.strict.deepEqual(r.value.slice(0, 3).map((v) => v.trim()), ['a', 'b', 'c'])
            assert.ok(r.value.length === 4 && /^finish at /.test(r.value[3]))
        })

        it('prog 無效記為 invalid prog, 執行失敗之工作項以錯誤文字記入 msg, 整體仍 resolve', async function() {
            let r = await settle(WBatch([
                { prog: '' },
                { args: '-v' },
                { prog: 'no-such-prog-for-unit-test', args: [] },
                { prog: 'node', args: ['-e', 'console.log(1 + 1)'] },
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state}`)
            assert.strict.equal(r.value.length, 5)
            assert.strict.equal(r.value[0], 'invalid prog')
            assert.strict.equal(r.value[1], 'invalid prog')
            assert.ok(typeof r.value[2] === 'string' && r.value[2] !== '', '執行失敗以錯誤文字記入')
            assert.strict.equal(r.value[3].trim(), '2')
        })

        it('設定項置於工作項之後亦套用於本次呼叫(行內與設定檔皆然)', async function() {
            let fd = mkdir('lateset')
            let fdLog = path.join(fd, 'logs')
            let r = await settle(WBatch([
                { prog: 'node', args: '-v' },
                { settings: { logFd: fdLog, logWhenSuccess: true } },
            ]))
            assert.ok(r.state === 'resolved' && r.value.length === 2)
            assert.strict.equal(listLogs(fdLog).length, 1)

            let fdLog2 = path.join(fd, 'logs2')
            let fp = path.join(fd, 'setting.json')
            fs.writeFileSync(fp, JSON.stringify([{ prog: 'node', args: '-v' }, { settings: { logFd: fdLog2, logWhenSuccess: true } }]), 'utf8')
            let r2 = await settle(WBatch(fp))
            assert.ok(r2.state === 'resolved' && r2.value.length === 2)
            assert.strict.equal(listLogs(fdLog2).length, 1)
        })

        it('設定檔內容為合法之非空陣列照常執行: 只有設定項亦可; 元素層級之無效(非物件、prog 無效)記為 invalid prog 而不 reject', async function() {
            //元素層級之既有定義(JSDoc): 無效之 prog 記入 invalid prog, 不使整體 reject; 型別檢測只作用於整體之形狀
            let fd = mkdir('filevalid')
            let fp1 = path.join(fd, 'only-settings.json')
            fs.writeFileSync(fp1, JSON.stringify([{ settings: { logWhenSuccess: true } }]), 'utf8')
            let r1 = await settle(WBatch(fp1))
            assert.ok(r1.state === 'resolved' && r1.value.length === 1 && /^finish at /.test(r1.value[0]), `只有設定項之陣列須 resolve, 實際 ${r1.state}`)
            let fp2 = path.join(fd, 'elements.json')
            fs.writeFileSync(fp2, JSON.stringify([1, 'a', { prog: 'node', args: ['-e', 'console.log(7)'] }]), 'utf8')
            let r2 = await settle(WBatch(fp2))
            assert.ok(r2.state === 'resolved', `實際 ${r2.state}`)
            assert.strict.equal(r2.value.length, 4)
            assert.strict.equal(r2.value[0], 'invalid prog')
            assert.strict.equal(r2.value[1], 'invalid prog')
            assert.strict.equal(r2.value[2].trim(), '7')
            //兩個以上之空元素: isearr 視為有效陣列(只有單一空元素才視為空), 不 reject, 逐項記 invalid prog(設定檔與行內一致)
            let fp3 = path.join(fd, 'two-empty.json')
            fs.writeFileSync(fp3, '[null, ""]', 'utf8')
            let r3 = await settle(WBatch(fp3))
            let r4 = await settle(WBatch([null, '']))
            for (let r of [r3, r4]) {
                assert.ok(r.state === 'resolved', `實際 ${r.state}`)
                assert.strict.equal(r.value.length, 3)
                assert.strict.equal(r.value[0], 'invalid prog')
                assert.strict.equal(r.value[1], 'invalid prog')
            }
        })

        it('輸入無效(非陣列且非檔案路徑字串、不存在之設定檔、設定檔內容無法解析)reject', async function() {
            let fd = mkdir('badinp')
            let fpBad = path.join(fd, 'bad.json')
            fs.writeFileSync(fpBad, '{ not json', 'utf8')
            let w = watch()
            let r1, r2, r3, r4
            try {
                r1 = await settle(WBatch(123))
                r2 = await settle(WBatch([]))
                r3 = await settle(WBatch(path.join(fd, 'notexist.json')))
                r4 = await settle(WBatch(fpBad))
            }
            finally {
                w.restore()
            }
            assert.strict.equal(r1.reason, 'input is not a string for path of json file or not an array for settings')
            assert.strict.equal(r2.reason, 'input is not a string for path of json file or not an array for settings')
            assert.strict.equal(r3.reason, 'input path is not file')
            assert.ok(r4.state === 'rejected' && r4.reason instanceof Error)
            assert.strict.match(r4.reason.message, /^invalid inp: must be a valid JSON5 file \(line \d+, column \d+\)$/)
            //未給 logFd(預設不寫 log): 錯誤亦不寫 log, 無任何寫檔回報
            assert.strict.deepEqual(w.logs, [])
            assert.strict.deepEqual(w.errs, [])
        })

    })

    describe('設定檔無法解析: 以固定訊息之 Error 拒絕, 只帶行列而不帶檔案內容', function() {

        for (let [name, c, line, column] of [
            ['未加引號之值', `[{ prog: 'a', args: [secret] }]`, 1, 22],
            ['第二行之大寫開頭值', `[\n  { prog: 'a', args: [S3cr3t] }]`, 2, 23],
            ['中文內容', `[{ prog: 'a', args: [密碼] }]`, 1, 22],
            ['空檔', '', 1, 1],
        ]) {
            it(`${name}: 訊息為行 ${line} 列 ${column}`, async function() {
                let fd = mkdir('badjson')
                let fp = path.join(fd, 'setting.json')
                fs.writeFileSync(fp, c, 'utf8')
                let r = await settle(WBatch(fp))
                assert.strict.equal(r.state, 'rejected')
                assert.ok(r.reason instanceof Error)
                assert.strict.equal(r.reason.message, `invalid inp: must be a valid JSON5 file (line ${line}, column ${column})`)
            })
        }

    })

    describe('R5 設定檔內容與行內設定走同一型別檢測: 無效形狀以同一固定訊息 reject, 先於任何工作', function() {

        let MSG = 'input is not a string for path of json file or not an array for settings'

        it('設定檔內容為無效形狀(空陣列、空物件、字串、數字、null、布林、僅含空元素之單項陣列): reject 同一固定訊息(不帶輸入值), 不寫 log、無回報', async function() {
            //spec(原則 4 所有入口一致): 設定檔與行內之形狀檢測同一處; 與行內 [] 之 reject 一致
            let shapes = [
                ['空陣列', '[]'],
                ['空物件', '{}'],
                ['字串', '"x"'],
                ['數字', '123'],
                ['null', 'null'],
                ['布林', 'true'],
                ['單項 null', '[null]'],
                ['單項空字串', '[""]'],
                ['單項空物件', '[{}]'],
                ['單項空陣列', '[[]]'],
                ['單項 NaN', '[NaN]'],
            ]
            let fd = mkdir('shape')
            let w = watch()
            let rs = []
            try {
                for (let [name, text] of shapes) {
                    let fp = path.join(fd, `s${rs.length}.json`)
                    fs.writeFileSync(fp, text, 'utf8')
                    rs.push([name, await settle(WBatch(fp))])
                }
            }
            finally {
                w.restore()
            }
            assert.strict.equal(rs.length, shapes.length)
            for (let [name, r] of rs) {
                assert.ok(r.state === 'rejected', `${name}: 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, MSG, `${name}: 訊息`)
            }
            assert.strict.deepEqual(w.logs, [])
            assert.strict.deepEqual(w.errs, [])
        })

        it('設定檔內容為物件映射(以鍵對應各項)亦拒, 工作不被執行(與行內之物件一致)', async function() {
            let fd = mkdir('objmap')
            let fpMark = path.join(fd, 'mark.txt')
            let fdLog = path.join(fd, 'logs')
            let fp = path.join(fd, 'setting.json')
            //含有效之 logFd 設定項: 若形狀檢測晚於設定之套用, 該次 reject 會把 error log 寫進 logFd(建立該夾), 以此釘住「先於任何設定之套用」
            fs.writeFileSync(fp, JSON.stringify({ a: { settings: { logFd: fdLog } }, b: progMark(fpMark) }), 'utf8')
            let r = await settle(WBatch(fp))
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.strict.equal(r.reason, MSG)
            assert.ok(!fs.existsSync(fpMark), '無效形狀須先於任何工作而拒')
            assert.ok(!fs.existsSync(fdLog), '無效形狀須先於任何設定之套用而拒(不得因其寫入 error log)')
        })

        it('行內之同形狀輸入 reject 同一固定訊息(與設定檔內容一致), 工作不被執行', async function() {
            let fd = mkdir('inline')
            let fpMark = path.join(fd, 'mark.txt')
            let fdLog = path.join(fd, 'logs')
            let inps = [
                ['未給', undefined],
                ['空陣列', []],
                ['空物件', {}],
                ['數字', 123],
                ['null', null],
                ['布林', true],
                ['單項 undefined', [undefined]],
                ['單項 null', [null]],
                ['單項空字串', ['']],
                ['單項空物件', [{}]],
                ['單項空陣列', [[]]],
                ['單項 NaN', [NaN]],
                ['物件映射', { a: progMark(fpMark) }],
                ['物件映射(含設定)', { a: { settings: { logFd: fdLog } } }],
            ]
            for (let [name, inp] of inps) {
                let r = await settle(WBatch(inp))
                assert.ok(r.state === 'rejected', `${name}: 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, MSG, `${name}: 訊息`)
            }
            assert.ok(!fs.existsSync(fpMark), '無效形狀須先於任何工作而拒')
            assert.ok(!fs.existsSync(fdLog), '無效形狀須先於任何設定之套用而拒(不得因其寫入 error log)')
        })

    })

    describe('R3 logFd 入口檢測: 給了而無效即拒, 先於任何副作用', function() {

        it('logFd 為既有檔案: reject 固定訊息(不帶輸入值), 工作未執行, 不懸置、無 unhandledRejection', async function() {
            //spec(中3/WB2): logFd 為既有檔案時舊版 Promise 永不落定
            let fd = mkdir('isfile')
            let fpFile = path.join(fd, 'afile.txt')
            fs.writeFileSync(fpFile, 'x')
            let fpMark = path.join(fd, 'mark.txt')
            let w = watch()
            let r
            try {
                r = await settle(WBatch([
                    { settings: { logFd: fpFile, logWhenSuccess: true } },
                    progMark(fpMark),
                ]))
                await yieldLoop()
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.strict.equal(r.reason, 'invalid settings.logFd: must be under a folder')
            assert.ok(!r.reason.includes(fd), '訊息不回顯輸入值(K9)')
            assert.ok(!fs.existsSync(fpMark), '入口檢測須先於任何副作用: 工作不得被執行')
            assert.strict.deepEqual(w.unhandled, [])
            assert.strict.equal(fs.readFileSync(fpFile, 'utf8'), 'x') //既有檔案不被動
        })

        it('logFd 結尾帶分隔字元之既有檔案亦拒', async function() {
            let fd = mkdir('isfile2')
            let fpFile = path.join(fd, 'afile.txt')
            fs.writeFileSync(fpFile, 'x')
            let fpMark = path.join(fd, 'mark.txt')
            let r = await settle(WBatch([{ settings: { logFd: fpFile + path.sep } }, progMark(fpMark)]))
            assert.ok(r.state === 'rejected')
            assert.ok(!fs.existsSync(fpMark))
        })

        it('logFd 為非字串或空字串(給了而非非空字串)皆拒, 工作未執行', async function() {
            let fd = mkdir('badtype')
            let fpMark = path.join(fd, 'mark.txt')
            let vs = [
                ['number', 123],
                ['zero', 0],
                ['true', true],
                ['false', false],
                ['object', { a: 1 }],
                ['array', ['x']],
                ['empty', ''],
            ]
            for (let [name, v] of vs) {
                let r = await settle(WBatch([{ settings: { logFd: v } }, progMark(fpMark)]))
                assert.ok(r.state === 'rejected', `${name}: 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, 'invalid settings.logFd: must be a non-empty string', `${name}: 訊息`)
                assert.ok(!fs.existsSync(fpMark), `${name}: 工作不得被執行`)
            }
        })

        it('logFd 為 null 或未給視為未給(不拒), 不寫 log', async function() {
            let fd = mkdir('unset')
            let fpMark = path.join(fd, 'mark.txt')
            let w = watch()
            let r1, r2
            try {
                r1 = await settle(WBatch([{ settings: { logFd: null, logWhenSuccess: true } }, progMark(fpMark)]))
                assert.ok(r1.state === 'resolved')
                assert.ok(fs.existsSync(fpMark), '工作照常執行')
                fs.rmSync(fpMark)
                r2 = await settle(WBatch([{ settings: { logWhenSuccess: true } }, progMark(fpMark)]))
                assert.ok(r2.state === 'resolved')
                assert.ok(fs.existsSync(fpMark))
            }
            finally {
                w.restore()
            }
            //未給 logFd: 即使 logWhenSuccess 為 true 亦不寫 log(無任何 output 或 failed 回報)
            assert.strict.deepEqual(w.logs, [])
            assert.strict.deepEqual(w.errs, [])
        })

        it('既有檔案之 logFd 置於工作項之後亦拒, 其前之工作項不被執行', async function() {
            let fd = mkdir('latefile')
            let fpFile = path.join(fd, 'afile.txt')
            fs.writeFileSync(fpFile, 'x')
            let fpMark = path.join(fd, 'mark.txt')
            let r = await settle(WBatch([progMark(fpMark), { settings: { logFd: fpFile } }]))
            assert.ok(r.state === 'rejected')
            assert.strict.equal(r.reason, 'invalid settings.logFd: must be under a folder')
            assert.ok(!fs.existsSync(fpMark))
        })

        it('置於工作項之後之設定項(logWhenError:false)於收尾時生效: 該次 reject 不寫 error log', async function() {
            let fd = mkdir('lateerr')
            let fdLog = path.join(fd, 'logs')
            let fpMark = path.join(fd, 'mark.txt')
            let r = await settle(WBatch([
                { settings: { logFd: fdLog } },
                progMark(fpMark),
                { settings: { logWhenError: false } },
                revoked(),
            ]))
            assert.ok(r.state === 'rejected' && r.reason instanceof TypeError)
            assert.ok(!fs.existsSync(fpMark), '全部設定項先掃描, 讀到撤銷之項目即 reject, 工作項不被執行')
            assert.strict.deepEqual(listLogs(fdLog), [])
        })

        it('無效 logFd 之設定項置於工作項之後亦拒, 且其前之工作項不被執行', async function() {
            let fd = mkdir('late')
            let fpMark1 = path.join(fd, 'mark1.txt')
            let fpMark2 = path.join(fd, 'mark2.txt')
            let r = await settle(WBatch([
                progMark(fpMark1),
                { settings: { logFd: 123 } },
                progMark(fpMark2),
            ]))
            assert.ok(r.state === 'rejected')
            assert.ok(!fs.existsSync(fpMark1), '前置之工作項亦不得被執行(全部檢測先於副作用)')
            assert.ok(!fs.existsSync(fpMark2))
        })

        it('多個設定項: 前一項有效、後一項無效亦拒(逐項檢測)', async function() {
            let fd = mkdir('multi')
            let fpMark = path.join(fd, 'mark.txt')
            let fdLog = path.join(fd, 'logs')
            let r = await settle(WBatch([
                { settings: { logFd: fdLog, logWhenSuccess: true } },
                { settings: { logFd: 123 } },
                progMark(fpMark),
            ]))
            assert.ok(r.state === 'rejected')
            assert.ok(!fs.existsSync(fpMark))
            //已套用之有效 logFd 仍收到此次拒絕之 error log(logWhenError 預設 true)
            let fns = listLogs(fdLog)
            assert.strict.equal(fns.length, 1)
            assert.ok(/^error-\d+\.log$/.test(fns[0]))
            assert.strict.equal(fs.readFileSync(path.join(fdLog, fns[0]), 'utf8'), JSON.stringify(r.reason, null, 2))
        })

        it('設定檔字串輸入含無效 logFd 亦拒', async function() {
            let fd = mkdir('fileinvalid')
            let fp = path.join(fd, 'setting.json')
            let fpMark = path.join(fd, 'mark.txt')
            fs.writeFileSync(fp, JSON.stringify([{ settings: { logFd: 123 } }, progMark(fpMark)]), 'utf8')
            let r = await settle(WBatch(fp))
            assert.ok(r.state === 'rejected')
            assert.strict.equal(r.reason, 'invalid settings.logFd: must be a non-empty string')
            assert.ok(!fs.existsSync(fpMark))
        })

        it('logFd 含 NUL 字元: 入口即拒固定訊息(不帶輸入值), 工作未執行, 不寫 log、無回報', async function() {
            //spec(R3): logFd 給了而無效即拒, 先於任何工作; 含 NUL 之路徑不可能寫入
            let fd = mkdir('nul')
            let fpMark = path.join(fd, 'mark.txt')
            let w = watch()
            let r
            try {
                r = await settle(WBatch([progMark(fpMark), { settings: { logFd: path.join(fd, 'a\u0000b'), logWhenSuccess: true } }]))
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.strict.equal(r.reason, 'invalid settings.logFd: must not contain a NUL character')
            assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
            assert.strict.deepEqual(w.logs, [])
            assert.strict.deepEqual(w.errs, [])
        })

        //給了而寫不出 log 之 logFd: [名稱, 相對於夾具之路徑, 訊息, 是否只在 Windows 為無效]
        let msgWinName = 'must not contain a name that is reserved on Windows or ends with a dot or space'
        let msgBadChar = 'must not contain a parent folder name with control characters or <>:"|?*'
        for (let [name, rel, msg, onlyWin] of [
            ['結尾為點', 'logs.', msgWinName, true],
            ['結尾為空白', 'logs ', msgWinName, true],
            ['中段以點結尾', 'a./logs', msgWinName, true],
            ['保留名 nul', 'nul', msgWinName, true],
            ['保留名 con', 'con', msgWinName, true],
            ['含 |', 'a|b', msgBadChar, true],
            ['含 *', 'a*b', msgBadChar, true],
            ['上層為檔案', 'afile.txt/sub', 'must be under a folder', false],
            ['上層為檔案而分隔字元重複', 'afile.txt//sub', 'must be under a folder', false],
            ['含純空白之段', 'x/  /logs', 'must not contain a blank path segment', false],
        ]) {
            it(`logFd 寫不出 log 者(${name}): 入口即拒固定訊息(不帶輸入值), 工作未執行, 不建立任何項目`, async function() {
                if (onlyWin && process.platform !== 'win32') {
                    this.skip()
                }
                //spec(R3 第 1 點): 於開始任何工作之前判定 log 檔可否寫入, 不合即拒; 設定項置於工作項之後亦然
                let fd = mkdir('nowrite')
                fs.writeFileSync(path.join(fd, 'afile.txt'), 'x')
                let fpMark = path.join(fd, 'mark.txt')
                let w = watch()
                let r
                try {
                    r = await settle(WBatch([progMark(fpMark), { settings: { logFd: `${fd}/${rel}`, logWhenSuccess: true } }]))
                    await yieldLoop()
                }
                finally {
                    w.restore()
                }
                assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, `invalid settings.logFd: ${msg}`)
                assert.strict.deepEqual(fs.readdirSync(fd), ['afile.txt'], '工作不得被執行, 亦不得建立資料夾')
                assert.strict.deepEqual([w.logs, w.errs, w.unhandled], [[], [], []])
            })
        }

        it('logFd 為純空白字串: 入口即拒, 工作未執行', async function() {
            let fpMark = path.join(mkdir('blank'), 'mark.txt')
            let r = await settle(WBatch([{ settings: { logFd: '   ' } }, progMark(fpMark)]))
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.strict.equal(r.reason, 'invalid settings.logFd: must not contain a blank path segment')
            assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
        })

        it('logFd 之上層為連結: 所指不存在者入口即拒, 所指為資料夾者照常寫 log', async function() {
            let fd = mkdir('linkup')
            fs.mkdirSync(path.join(fd, 'real'))
            let links = [['gone', 'lk1'], ['real', 'lk2']].map(([to, name]) => {
                fs.symlinkSync(path.join(fd, to), path.join(fd, name), 'junction')
                return path.join(fd, name)
            })
            try {
                let fpMark = path.join(fd, 'mark.txt')
                let r = await settle(WBatch([{ settings: { logFd: links[0] } }, progMark(fpMark)]))
                assert.strict.equal(r.reason, 'invalid settings.logFd: must be under a folder')
                assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
                let r2 = await settle(WBatch([{ settings: { logFd: path.join(links[1], 'n'), logWhenSuccess: true } }, progMark(fpMark)]))
                assert.ok(r2.state === 'resolved', `實際 ${r2.state} ${r2.reason}`)
                assert.strict.equal(listLogs(path.join(fd, 'real', 'n')).length, 1)
            }
            finally {
                links.forEach((v) => fs.unlinkSync(v)) //只拆連結
            }
        })

        it('有效之 logFd 照常執行並寫 log: 不存在而可建立、已存在、相對、結尾帶分隔字元、帶副檔名之保留名', async function() {
            let fd = mkdir('valid')
            fs.mkdirSync(path.join(fd, 'exist'))
            let vs = [
                [path.join(fd, 'new', 'b', 'c'), 'new/b/c'],
                [path.join(fd, 'exist'), 'exist'],
                [path.relative(process.cwd(), path.join(fd, 'rel')), 'rel'],
                [`./${path.relative(process.cwd(), path.join(fd, 'rel2')).replaceAll('\\', '/')}`, 'rel2'],
                [`${fd}/tail1/`, 'tail1'],
                [`${fd}/tail2${path.sep}`, 'tail2'],
                [`${fd}/tail3//`, 'tail3'],
                [`${fd}/mid//b`, 'mid/b'],
                [path.join(fd, 'con.d'), 'con.d'],
                [path.join(fd, ' 記 錄'), ' 記 錄'],
            ]
            for (let [v, rel] of vs) {
                let w = watch()
                let r
                try {
                    r = await settle(WBatch([{ settings: { logFd: v, logWhenSuccess: true } }]))
                }
                finally {
                    w.restore()
                }
                assert.ok(r.state === 'resolved', `[${rel}] 實際 ${r.state} ${r.reason}`)
                let fns = listLogs(path.join(fd, rel))
                assert.strict.equal(fns.length, 1, rel)
                assert.strict.deepEqual([w.logs, w.errs], [[`output success to: ${path.join(fd, rel, fns[0])}`], []], rel)
            }
        })

        it('logFd 為指向既有檔案之連結: 入口即拒, 工作未執行', async function() {
            //spec(R3): 連結以其所指判定(followLink), 指向檔案者不可能作為資料夾使用
            let fd = mkdir('linkfile')
            let fpLink = path.join(fd, 'lk')
            fs.writeFileSync(fpLink, 'x')
            let fpMark = path.join(fd, 'mark.txt')
            let restore = fakeFileLink(fpLink)
            let r
            try {
                r = await settle(WBatch([{ settings: { logFd: fpLink } }, progMark(fpMark)]))
            }
            finally {
                restore()
            }
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.strict.equal(r.reason, 'invalid settings.logFd: must be under a folder')
            assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
        })

        it('設定檔為指向檔案之連結: 照常讀取並執行', async function() {
            //spec(R3): 設定檔以連結所指判定(followLink)
            let fd = mkdir('linkset')
            let fpLink = path.join(fd, 'setting.json')
            fs.writeFileSync(fpLink, JSON.stringify([progEcho('via-link')]), 'utf8')
            let restore = fakeFileLink(fpLink)
            let r
            try {
                r = await settle(WBatch(fpLink))
            }
            finally {
                restore()
            }
            assert.ok(r.state === 'resolved', `須 resolve, 實際 ${r.state} ${r.reason}`)
            assert.strict.equal(r.value[0].trim(), 'via-link')
        })

        it('指向資料夾之連結(junction): 作為 logFd 照常寫 log, 作為設定檔路徑仍拒', async function() {
            let fd = mkdir('linkdir')
            let fdReal = path.join(fd, 'real')
            let fdLink = path.join(fd, 'lk')
            fs.mkdirSync(fdReal)
            fs.symlinkSync(fdReal, fdLink, 'junction')
            try {
                let r = await settle(WBatch([{ settings: { logFd: fdLink, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
                assert.strict.equal(listLogs(fdReal).length, 1)
                let r2 = await settle(WBatch(fdLink))
                assert.strict.equal(r2.reason, 'input path is not file')
            }
            finally {
                fs.rmdirSync(fdLink) //只拆連結
            }
        })

        it('logWhenSuccess、logWhenError 非布林照舊忽略(不拒)', async function() {
            let fd = mkdir('bool')
            let fdLog = path.join(fd, 'logs')
            let r = await settle(WBatch([
                { settings: { logFd: fdLog, logWhenSuccess: 'true', logWhenError: 1 } },
                { prog: 'node', args: '-v' },
            ]))
            assert.ok(r.state === 'resolved')
            assert.strict.deepEqual(listLogs(fdLog), []) //'true' 非布林, 視為未給, 預設 false
        })

    })

    describe('R2 寫 log 失敗與工作結果分開', function() {

        it('入口檢測通過後 logFd 於執行中變為檔案: 成功路徑寫 log 失敗不使 Promise 懸置, 工作結果照常 resolve, 失敗經 console.error 回報', async function() {
            //spec(中3/WB2): 寫 log 失敗不得使 WBatch 之 Promise 懸置或另生 unhandledRejection; 寫 log 之失敗不影響工作之成敗
            let fd = mkdir('runfail')
            let fdLog = path.join(fd, 'logs') //入口檢測時不存在, 通過
            let w = watch()
            let r
            try {
                r = await settle(WBatch([
                    { settings: { logFd: fdLog, logWhenSuccess: true } },
                    progMakeFile(fdLog), //工作本身把 logFd 建成檔案 → 其後寫 log 必失敗
                    { prog: 'node', args: '-v' },
                ]))
                await yieldLoop()
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'resolved', `須 resolve(工作成功), 實際 ${r.state}`)
            assert.ok(Array.isArray(r.value) && r.value.length === 3, 'msg 為 3 項(2 個工作輸出與 finish)')
            assert.ok(/^v\d+/.test(r.value[1]), '第二個工作之輸出為 node 版本')
            assert.ok(w.errs.length === 1 && /^failed to output success: \S/.test(w.errs[0]), `須回報寫 log 失敗並附原因, 實際 ${JSON.stringify(w.errs)}`)
            assert.ok(!w.logs.some((v) => v.startsWith('output success to: ')), '失敗時不印 output success')
            assert.strict.deepEqual(w.unhandled, [], '不得另生 unhandledRejection')
            assert.ok(fs.statSync(fdLog).isFile(), '前提: logFd 確為檔案')
        })

        it('錯誤路徑寫 log 失敗: 工作之 reject 原值照常傳出(不被寫 log 之錯誤取代), 不懸置', async function() {
            //以讀取時先把 logFd 建為檔案、再拋 TypeError 之設定項, 使 core reject 且其後寫 error log 失敗
            //(此項排在有效之 logFd 設定項之後: logFd 通過入口檢測, 才於讀取此項時變為檔案)
            let fd = mkdir('errfail')
            let fdLog = path.join(fd, 'logs')
            let hostile = new Proxy({}, {
                get() {
                    fs.writeFileSync(fdLog, 'x')
                    throw new TypeError('hostile entry')
                },
            })
            let w = watch()
            let r
            try {
                r = await settle(WBatch([
                    { settings: { logFd: fdLog, logWhenError: true } },
                    hostile,
                ]))
                await yieldLoop()
            }
            finally {
                w.restore()
            }
            assert.ok(fs.existsSync(fdLog) && fs.statSync(fdLog).isFile(), '前提: 讀取該項時 logFd 已變為檔案')
            assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
            assert.ok(r.reason instanceof TypeError && r.reason.message === 'hostile entry', 'reject 值須為工作(core)之原錯誤, 不被寫 log 之錯誤取代')
            assert.ok(w.errs.length === 1 && w.errs[0].startsWith('failed to output error: '), `須回報寫 error log 失敗, 實際 ${JSON.stringify(w.errs)}`)
            assert.strict.deepEqual(w.unhandled, [])
        })

        it('錯誤路徑寫 log 成功: logWhenError 預設 true, 寫出 error-<時間>.log', async function() {
            let fd = mkdir('errok')
            let fdLog = path.join(fd, 'logs')
            let w = watch()
            let r
            try {
                r = await settle(WBatch([{ settings: { logFd: fdLog } }, revoked()]))
            }
            finally {
                w.restore()
            }
            assert.ok(r.state === 'rejected' && r.reason instanceof TypeError)
            let fns = listLogs(fdLog)
            assert.strict.equal(fns.length, 1)
            assert.ok(/^error-\d+\.log$/.test(fns[0]))
            assert.ok(w.logs.some((v) => v.startsWith('output error to: ')))
        })

        it('reject 之值為 Error 時 error log 記其錯誤訊息(不為空物件, 不含堆疊); Node 原生錯誤只記錯誤碼, 不含路徑', async function() {
            //spec(R2): 非字串者以 getErrorMessage 取文字, 與寫 log 失敗時 console.error 之文字同一來源
            let fd = mkdir('errtext')
            let thrower = (err) => ({
                get prog() {
                    throw err
                }
            })
            let errNative = null
            try {
                fs.readFileSync(path.join(fd, 'notexist.txt'))
            }
            catch (err) {
                errNative = err
            }
            assert.ok(errNative.message.includes('notexist.txt'), '前提: 原生訊息含路徑')
            for (let [name, err, text] of [
                ['typeerror', new TypeError('reason of failure'), 'reason of failure'],
                ['native', errNative, 'operation failed (code ENOENT)'],
                ['object', { message: 'text of object' }, 'text of object'],
                ['string', 'plain "text"', 'plain "text"'],
            ]) {
                let fdLog = path.join(fd, name)
                let r = await settle(WBatch([{ settings: { logFd: fdLog } }, thrower(err)]))
                assert.ok(r.state === 'rejected' && r.reason === err, `${name}: reject 之值不變`)
                let fns = listLogs(fdLog)
                assert.strict.equal(fns.length, 1, name)
                assert.strict.equal(fs.readFileSync(path.join(fdLog, fns[0]), 'utf8'), JSON.stringify(text), name)
            }
        })

        it('logWhenError:false 時錯誤不寫 log', async function() {
            let fd = mkdir('errno')
            let fdLog = path.join(fd, 'logs')
            let r = await settle(WBatch([{ settings: { logFd: fdLog, logWhenError: false } }, revoked()]))
            assert.ok(r.state === 'rejected')
            assert.strict.deepEqual(listLogs(fdLog), [])
        })

        it('寫 log 流程中之意外拋錯(非 fsWriteText 之失敗)亦不影響工作結果', async function() {
            //以 console.log(寫入成功後之回報, 位於 logMsg 之 try 內)拋錯作為「寫 log 流程中之意外拋錯」, 不依賴實作用哪個 path 函式
            let fd = mkdir('boom')
            let fdLog = path.join(fd, 'logs')
            let w = watch()
            let oriLog = console.log
            console.log = (...args) => {
                if (String(args[0]).startsWith('output success to: ')) {
                    throw new Error('boom')
                }
                return oriLog(...args)
            }
            let r
            try {
                r = await settle(WBatch([{ settings: { logFd: fdLog, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                await yieldLoop()
            }
            finally {
                console.log = oriLog
                w.restore()
            }
            assert.ok(r.state === 'resolved' && r.value.length === 2, `須 resolve, 實際 ${r.state}`)
            assert.ok(w.errs.length === 1 && w.errs[0].startsWith('failed to output success: '), `須回報寫 log 失敗, 實際 ${JSON.stringify(w.errs)}`)
            assert.ok(w.errs[0].includes('boom'))
            assert.strict.deepEqual(w.unhandled, [])
        })

        it('回報本身(console.error)拋錯亦不外拋, 工作結果照常 resolve 與 reject', async function() {
            let fd = mkdir('errthrow')
            let fdLog = path.join(fd, 'logs')
            let w = watch()
            let oriError = console.error
            let nCalled = 0
            console.error = () => {
                nCalled += 1
                throw new Error('console is broken')
            }
            let r1, r2
            try {
                //成功路徑: 工作項把 logFd 建成檔案, 使寫 log 失敗而須回報
                r1 = await settle(WBatch([
                    { settings: { logFd: fdLog, logWhenSuccess: true } },
                    progMakeFile(fdLog),
                ]))
                //錯誤路徑: logFd 通過入口檢測後, 於讀取其後之項目時才變為檔案, 使寫 error log 失敗而須回報
                let fdLog2 = path.join(fd, 'logs2')
                let hostile = new Proxy({}, {
                    get() {
                        fs.writeFileSync(fdLog2, 'x')
                        throw new TypeError('hostile entry')
                    },
                })
                r2 = await settle(WBatch([{ settings: { logFd: fdLog2 } }, hostile]))
                await yieldLoop()
            }
            finally {
                console.error = oriError
                w.restore()
            }
            assert.ok(r1.state === 'resolved' && r1.value.length === 2, `須 resolve, 實際 ${r1.state}`)
            assert.ok(r2.state === 'rejected' && r2.reason instanceof TypeError, `須以工作之原錯誤 reject, 實際 ${r2.state}`)
            assert.strict.equal(nCalled, 2, '兩次寫 log 失敗皆須嘗試回報')
            assert.strict.deepEqual(w.unhandled, [])
        })

    })

    describe('R6 同一秒內之同類型 log 不覆蓋(檔名加序號)', function() {

        let restoreClock = null
        let w = null

        beforeEach(function() {
            w = watch()
            restoreClock = freezeClock()
        })

        afterEach(function() {
            restoreClock()
            w.restore()
        })

        function inp(fdLog, s) {
            return [{ settings: { logFd: fdLog, logWhenSuccess: true } }, progEcho(s)]
        }

        function reported(type) {
            let prefix = `output ${type} to: `
            return w.logs.filter((v) => v.startsWith(prefix)).map((v) => path.basename(v.slice(prefix.length)))
        }

        it('同一秒內連續三次: 三個檔皆保留, 第一個檔名不變、其後加 _2、_3, 內容各為該次之結果, 回報之路徑即實際寫入之檔', async function() {
            //spec(R6): 既有之 log 不被覆蓋; 無同名時檔名同前版 `<類型>-<時間>.log`
            let fdLog = path.join(mkdir('same'), 'logs')
            for (let s of ['first', 'second', 'third']) {
                let r = await settle(WBatch(inp(fdLog, s)))
                assert.ok(r.state === 'resolved')
            }
            let fns = [`success-${TS}.log`, `success-${TS}_2.log`, `success-${TS}_3.log`]
            assert.strict.deepEqual(listLogs(fdLog), [...fns].sort())
            assert.strict.deepEqual(fns.map((fn) => readFirst(path.join(fdLog, fn))), ['first', 'second', 'third'])
            assert.strict.deepEqual(reported('success'), fns)
            assert.strict.deepEqual(w.errs, [])
        })

        it('error log 亦不覆蓋; 類型不同者各自命名, 不互相加序號', async function() {
            let fdLog = path.join(mkdir('sameerr'), 'logs')
            let r0 = await settle(WBatch(inp(fdLog, 'ok')))
            let r1 = await settle(WBatch([{ settings: { logFd: fdLog } }, revoked()]))
            let r2 = await settle(WBatch([{ settings: { logFd: fdLog } }, revoked()]))
            assert.ok(r0.state === 'resolved' && r1.state === 'rejected' && r2.state === 'rejected')
            assert.strict.deepEqual(listLogs(fdLog), [`error-${TS}.log`, `error-${TS}_2.log`, `success-${TS}.log`].sort())
        })

        it('同一秒內之並行呼叫: 每次各得一檔', async function() {
            let fdLog = path.join(mkdir('samepar'), 'logs')
            let ss = ['p1', 'p2', 'p3', 'p4']
            let rs = await Promise.all(ss.map((s) => settle(WBatch(inp(fdLog, s)))))
            assert.ok(rs.every((r) => r.state === 'resolved'))
            let fns = listLogs(fdLog)
            assert.strict.equal(fns.length, 4)
            assert.strict.deepEqual(fns.map((fn) => readFirst(path.join(fdLog, fn))).sort(), ss)
        })

        it('既有之同名檔(如他行程所寫)不被覆蓋', async function() {
            let fdLog = path.join(mkdir('exist'), 'logs')
            fs.mkdirSync(fdLog, { recursive: true })
            fs.writeFileSync(path.join(fdLog, `success-${TS}.log`), 'old', 'utf8')
            let r = await settle(WBatch(inp(fdLog, 'new')))
            assert.ok(r.state === 'resolved')
            assert.strict.equal(fs.readFileSync(path.join(fdLog, `success-${TS}.log`), 'utf8'), 'old')
            assert.strict.equal(readFirst(path.join(fdLog, `success-${TS}_2.log`)), 'new')
        })

        it('檢查之後、寫入之前他方建立同名檔: 不覆蓋他方之檔, 改用下一序號', async function() {
            //以寫檔當下先寫入他方之內容模擬他行程搶先
            let fdLog = path.join(mkdir('race'), 'logs')
            let fpBase = path.join(fdLog, `success-${TS}.log`)
            let ori = fs.writeFileSync
            let n = 0
            fs.writeFileSync = function(fp, ...rest) {
                if (typeof fp === 'string' && path.resolve(fp) === fpBase && n === 0) {
                    n += 1
                    ori.call(fs, fp, 'other', 'utf8')
                }
                return ori.call(fs, fp, ...rest)
            }
            let r
            try {
                r = await settle(WBatch(inp(fdLog, 'mine')))
            }
            finally {
                fs.writeFileSync = ori
            }
            assert.ok(r.state === 'resolved')
            assert.strict.equal(n, 1, '前提: 模擬之搶先確實發生')
            assert.strict.equal(fs.readFileSync(fpBase, 'utf8'), 'other')
            assert.strict.equal(readFirst(path.join(fdLog, `success-${TS}_2.log`)), 'mine')
            assert.strict.deepEqual(w.errs, [])
        })

        //預先占用序號 1(無序號)至 nMax 之檔名
        function occupy(fdLog, nMax) {
            fs.mkdirSync(fdLog, { recursive: true })
            for (let i = 1; i <= nMax; i++) {
                fs.writeFileSync(path.join(fdLog, `success-${TS}${i === 1 ? '' : `_${i}`}.log`), 'old', 'utf8')
            }
        }

        it('序號上限 1000: 已占用至 999 時寫入 _1000', async function() {
            let fdLog = path.join(mkdir('cap999'), 'logs')
            occupy(fdLog, 999)
            let r = await settle(WBatch(inp(fdLog, 'last')))
            assert.ok(r.state === 'resolved')
            assert.strict.equal(readFirst(path.join(fdLog, `success-${TS}_1000.log`)), 'last')
            assert.strict.equal(listLogs(fdLog).length, 1000)
            assert.strict.deepEqual(w.errs, [])
        })

        it('序號 1000 個皆占用: 回報寫 log 失敗, 不覆蓋、不另生檔, 工作結果照常 resolve', async function() {
            let fdLog = path.join(mkdir('cap1000'), 'logs')
            occupy(fdLog, 1000)
            let r = await settle(WBatch(inp(fdLog, 'over')))
            assert.ok(r.state === 'resolved' && r.value.length === 2)
            assert.strict.equal(listLogs(fdLog).length, 1000)
            assert.ok(listLogs(fdLog).every((fn) => fs.readFileSync(path.join(fdLog, fn), 'utf8') === 'old'))
            assert.strict.deepEqual(w.errs, ['failed to output success: invalid fp: must not already exist'])
            assert.strict.deepEqual(reported('success'), [])
        })

        it('同名以外之寫入失敗不改試序號: 只嘗試一次並回報', async function() {
            let fdLog = path.join(mkdir('eacces'), 'logs')
            let ori = fs.writeFileSync
            let n = 0
            fs.writeFileSync = function(fp, ...rest) {
                if (typeof fp === 'string' && fp.endsWith('.log') && n === 0) {
                    n += 1
                    throw Object.assign(new Error('denied'), { code: 'EACCES' })
                }
                return ori.call(fs, fp, ...rest)
            }
            let r
            try {
                r = await settle(WBatch(inp(fdLog, 'x')))
            }
            finally {
                fs.writeFileSync = ori
            }
            assert.ok(r.state === 'resolved')
            assert.strict.deepEqual(listLogs(fdLog), [])
            assert.ok(w.errs.length === 1 && w.errs[0].startsWith('failed to output success: ') && w.errs[0].includes('EACCES'), `實際 ${JSON.stringify(w.errs)}`)
        })

    })

    describe('R4 設定每次呼叫各自持有(不殘留、不互相覆蓋)', function() {

        it('第二次呼叫不給設定: 不沿用前次之 logFd 與 logWhenSuccess', async function() {
            //spec(N3): 前次呼叫之設定不得影響下次
            //以 console 之 output 行計次(第二次呼叫若寫入他處, 本夾之檔案數看不出)
            let fd = mkdir('res1')
            let fdLog = path.join(fd, 'logs')
            let w = watch()
            try {
                let r1 = await settle(WBatch([{ settings: { logFd: fdLog, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
                assert.ok(r1.state === 'resolved')
                assert.strict.equal(w.logs.filter((v) => v.startsWith('output success to: ')).length, 1)
                let r2 = await settle(WBatch([{ prog: 'node', args: '-v' }]))
                assert.ok(r2.state === 'resolved')
            }
            finally {
                w.restore()
            }
            assert.strict.equal(w.logs.filter((v) => v.startsWith('output success to: ')).length, 1, '第二次呼叫不得再寫入前次之 logFd')
            assert.strict.equal(listLogs(fdLog).length, 1)
        })

        it('第二次呼叫只給 logFd: logWhenSuccess 回到預設 false(不沿用前次之 true)', async function() {
            let fd = mkdir('res2')
            let fdA = path.join(fd, 'A')
            let fdB = path.join(fd, 'B')
            let r1 = await settle(WBatch([{ settings: { logFd: fdA, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
            assert.ok(r1.state === 'resolved')
            let r2 = await settle(WBatch([{ settings: { logFd: fdB } }, { prog: 'node', args: '-v' }]))
            assert.ok(r2.state === 'resolved')
            assert.strict.equal(listLogs(fdA).length, 1)
            assert.strict.deepEqual(listLogs(fdB), [], '前次之 logWhenSuccess:true 不得殘留')
        })

        it('第二次呼叫: logWhenError 回到預設 true(不沿用前次之 false)', async function() {
            let fd = mkdir('res3')
            let fdA = path.join(fd, 'A')
            let fdB = path.join(fd, 'B')
            let r1 = await settle(WBatch([{ settings: { logFd: fdA, logWhenError: false } }, revoked()]))
            assert.ok(r1.state === 'rejected')
            assert.strict.deepEqual(listLogs(fdA), [])
            let r2 = await settle(WBatch([{ settings: { logFd: fdB } }, revoked()]))
            assert.ok(r2.state === 'rejected')
            assert.strict.equal(listLogs(fdB).length, 1, '前次之 logWhenError:false 不得殘留')
        })

        it('第一次呼叫無設定而 reject: 第二次之 logFd 不被前次影響, 且前次之 logFd 不被用於第二次之錯誤', async function() {
            let fd = mkdir('res4')
            let fdA = path.join(fd, 'A')
            let r1 = await settle(WBatch([{ settings: { logFd: fdA, logWhenSuccess: true } }, { prog: 'node', args: '-v' }]))
            assert.ok(r1.state === 'resolved')
            //輸入型別錯誤之 reject(未給任何設定): 不得把 error log 寫進前次之 logFd
            let r2 = await settle(WBatch(123))
            assert.ok(r2.state === 'rejected')
            assert.strict.equal(r2.reason, 'input is not a string for path of json file or not an array for settings')
            assert.strict.equal(listLogs(fdA).length, 1, '不得寫入前次之 logFd')
            let r3 = await settle(WBatch(path.join(fd, 'notexist.json')))
            assert.ok(r3.state === 'rejected')
            assert.strict.equal(r3.reason, 'input path is not file')
            assert.strict.equal(listLogs(fdA).length, 1, '不得寫入前次之 logFd')
        })

        it('並行呼叫各用各自之設定(不互相覆蓋)', async function() {
            let fd = mkdir('par')
            let fdA = path.join(fd, 'A')
            let fdB = path.join(fd, 'B')
            let [r1, r2] = await Promise.all([
                settle(WBatch([{ settings: { logFd: fdA, logWhenSuccess: true } }, { prog: 'node', args: '-v' }])),
                settle(WBatch([{ settings: { logFd: fdB, logWhenSuccess: true } }, { prog: 'node', args: '-v' }])),
            ])
            assert.ok(r1.state === 'resolved' && r2.state === 'resolved')
            assert.strict.equal(listLogs(fdA).length, 1)
            assert.strict.equal(listLogs(fdB).length, 1)
        })

        it('同一呼叫內多個設定項: 後項覆蓋前項(逐鍵), 無效之布林沿用前項', async function() {
            let fd = mkdir('seq')
            let fdA = path.join(fd, 'A')
            let fdB = path.join(fd, 'B')
            let r = await settle(WBatch([
                { settings: { logFd: fdA, logWhenSuccess: true } },
                { settings: { logFd: fdB, logWhenSuccess: 'x' } }, //logFd 覆蓋; logWhenSuccess 無效, 沿用 true
                { prog: 'node', args: '-v' },
            ]))
            assert.ok(r.state === 'resolved')
            assert.strict.deepEqual(listLogs(fdA), [])
            assert.strict.equal(listLogs(fdB).length, 1)
        })

    })

    describe('R3 logFd 尾端之分隔字元與「.」段: 去掉後再判定是否為既有檔案', function() {

        //使 fs.statSync、fs.lstatSync 對「<檔案>/」「<檔案>/.」拋 ENOTDIR, 即非 Windows 之行為(Windows 會略過尾端而查到檔案本身); 回傳還原函數
        function posixStat() {
            let oris = { statSync: fs.statSync, lstatSync: fs.lstatSync }
            for (let k of Object.keys(oris)) {
                fs[k] = function(p, ...rest) {
                    if (typeof p === 'string' && /[\\/]\.?$/.test(p) && oris.statSync.call(fs, p, { throwIfNoEntry: false })?.isFile()) {
                        throw Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
                    }
                    return oris[k].call(fs, p, ...rest)
                }
            }
            return () => {
                Object.assign(fs, oris)
            }
        }

        it('既有檔案加各種尾端寫法: 皆於入口拒絕, 工作未執行(含狀態查詢對「<檔案>/」失敗之系統)', async function() {
            let fd = mkdir('tail')
            let fpFile = path.join(fd, 'afile.txt')
            fs.writeFileSync(fpFile, 'x')
            let fpMark = path.join(fd, 'mark.txt')
            for (let tail of ['/', '//', '/.', '/./', '/././', path.sep, `${path.sep}.`]) {
                let restore = posixStat()
                let r
                try {
                    r = await settle(WBatch([{ settings: { logFd: `${fpFile}${tail}` } }, progMark(fpMark)]))
                }
                finally {
                    restore()
                }
                assert.ok(r.state === 'rejected', `[${tail}] 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, 'invalid settings.logFd: must be under a folder', `[${tail}]`)
                assert.ok(!fs.existsSync(fpMark), `[${tail}] 工作不得被執行`)
            }
        })

        it('資料夾加各種尾端寫法、根目錄、「.」「..」照常通過', async function() {
            let fd = mkdir('tailok')
            fs.mkdirSync(path.join(fd, 'dir'))
            fs.writeFileSync(path.join(fd, 'a'), 'x')
            for (let v of [`${fd}/dir/`, `${fd}/dir/.`, `${fd}/dir/..`, path.parse(fd).root, path.sep, '.', '..', './', './.', `${fd}/a.b`]) {
                let r = await settle(WBatch([{ settings: { logFd: v } }]))
                assert.ok(r.state === 'resolved', `[${v}] 實際 ${r.state} ${r.reason}`)
            }
        })

        it('Windows: 只有兩個反斜線、只有一個斜線者寫不出 log, 於入口拒絕, 工作未執行', async function() {
            if (process.platform !== 'win32') {
                this.skip()
            }
            let fpMark = path.join(mkdir('tailroot'), 'mark.txt')
            for (let v of ['\\\\', '/']) {
                let r = await settle(WBatch([{ settings: { logFd: v } }, progMark(fpMark)]))
                assert.ok(r.state === 'rejected', `[${v}] 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, 'invalid settings.logFd: must be a file path', `[${v}]`)
                assert.ok(!fs.existsSync(fpMark), `[${v}] 工作不得被執行`)
            }
        })

        it('非 Windows: 反斜線為檔名之一部分而不去除; 經連結之「..」不以字面化簡', async function() {
            if (process.platform === 'win32') {
                this.skip()
            }
            let fd = mkdir('tailposix')
            fs.writeFileSync(path.join(fd, 'a'), 'x')
            fs.writeFileSync(path.join(fd, 'x'), 'x')
            fs.mkdirSync(path.join(fd, 'real', 'sub'), { recursive: true })
            fs.symlinkSync(path.join(fd, 'real', 'sub'), path.join(fd, 'lk'))
            for (let [v, fdLog] of [
                [`${fd}/a\\`, path.join(fd, 'a\\')], //a 為既有檔案, a\ 為另一名稱
                [`${fd}/lk/../x`, path.join(fd, 'real', 'x')], //字面化簡會指到既有檔案 x
            ]) {
                let r = await settle(WBatch([{ settings: { logFd: v, logWhenSuccess: true } }]))
                assert.ok(r.state === 'resolved', `[${v}] 實際 ${r.state} ${r.reason}`)
                assert.strict.equal(listLogs(fdLog).length, 1, v)
            }
        })

    })

    describe('R3 被拒之設定項: 其 logWhenSuccess、logWhenError 先於 logFd 之檢測生效', function() {

        it('後項之 logFd 無效而同項給 logWhenError:false: 不寫 error log(與鍵之次序無關)', async function() {
            let fd = mkdir('sameitem')
            for (let settings of [{ logFd: 123, logWhenError: false }, { logWhenError: false, logFd: 123 }]) {
                let fdLog = path.join(fd, Object.keys(settings)[0])
                let r = await settle(WBatch([{ settings: { logFd: fdLog } }, { settings }]))
                assert.strict.equal(r.reason, 'invalid settings.logFd: must be a non-empty string')
                assert.strict.deepEqual(listLogs(fdLog), [])
            }
        })

        it('前項給 logWhenError:false、後項之 logFd 無效而同項改為 true: 寫 error log 至前項之資料夾', async function() {
            let fdLog = path.join(mkdir('sameitemtrue'), 'logs')
            let r = await settle(WBatch([{ settings: { logFd: fdLog, logWhenError: false } }, { settings: { logFd: 123, logWhenError: true } }]))
            assert.ok(r.state === 'rejected')
            assert.strict.equal(listLogs(fdLog).length, 1)
        })

    })

    describe('R5 設定項之設定錯誤: 整次拒絕, 不靜默略過', function() {

        it('同一元素同時給 settings 與 prog: reject 固定訊息(帶索引, 不帶輸入值), 一個程式都不執行; 行內與設定檔一致', async function() {
            let fd = mkdir('both')
            let fpMark = path.join(fd, 'mark.txt')
            let n = 0
            for (let settings of [{}, { logWhenSuccess: true }, { logFd: path.join(fd, 'own') }]) {
                for (let prog of ['node', '', 0]) {
                    n += 1
                    let inp = [progMark(fpMark), { ...progMark(fpMark), settings, prog }, progMark(fpMark)]
                    let fp = path.join(fd, `s${n}.json`)
                    fs.writeFileSync(fp, JSON.stringify(inp), 'utf8')
                    for (let r of [await settle(WBatch(inp)), await settle(WBatch(fp))]) {
                        assert.ok(r.state === 'rejected', `須 reject, 實際 ${r.state}`)
                        assert.strict.equal(r.reason, 'invalid inp[1]: must not have both settings and prog')
                    }
                }
            }
            assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
            assert.ok(!fs.existsSync(path.join(fd, 'own')), '被拒元素之 logFd 不套用')
        })

        it('settings 給了而非物件: reject 固定訊息, 一個程式都不執行', async function() {
            let fpMark = path.join(mkdir('nonobj'), 'mark.txt')
            class Settings {}
            for (let settings of [123, 0, 'x', '', true, false, [], [{ logFd: 'x' }], () => {}, new Map(), new Date(), new Settings()]) {
                let r = await settle(WBatch([progMark(fpMark), { settings }]))
                assert.ok(r.state === 'rejected', `${String(settings)}: 須 reject, 實際 ${r.state}`)
                assert.strict.equal(r.reason, 'invalid inp[1].settings: must be an object')
            }
            assert.ok(!fs.existsSync(fpMark), '工作不得被執行')
        })

        it('settings 為無原型或帶 Symbol.toStringTag 之一般物件: 照常為設定項', async function() {
            let fd = mkdir('plainobj')
            for (let [name, base] of [['noproto', Object.create(null)], ['tagged', { [Symbol.toStringTag]: 'Settings' }]]) {
                let fdLog = path.join(fd, name)
                let r = await settle(WBatch([{ settings: Object.assign(base, { logFd: fdLog, logWhenSuccess: true }) }]))
                assert.ok(r.state === 'resolved', `${name}: 實際 ${r.state} ${r.reason}`)
                assert.strict.equal(listLogs(fdLog).length, 1, name)
            }
        })

        it('settings 或 prog 為 undefined、null 視為未給: 照常為工作項或設定項', async function() {
            let fdLog = path.join(mkdir('nullish'), 'logs')
            let r = await settle(WBatch([
                { settings: undefined, ...progEcho('a') },
                { settings: null, ...progEcho('b') },
                { settings: { logFd: fdLog }, prog: null },
                { settings: { logWhenSuccess: true }, prog: undefined },
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
            assert.strict.deepEqual(r.value.slice(0, 2).map((v) => v.trim()), ['a', 'b'])
            assert.strict.equal(r.value.length, 3)
            assert.strict.equal(listLogs(fdLog).length, 1)
        })

        it('兩種設定錯誤之 error log 寫至前一設定項之資料夾; 該元素給 logWhenError:false 者不寫', async function() {
            let fd = mkdir('bothlog')
            for (let [name, item, count] of [
                ['both', { settings: {}, prog: 'node' }, 1],
                ['nonobj', { settings: 1 }, 1],
                ['nolog', { settings: { logWhenError: false }, prog: 'node' }, 0],
            ]) {
                let fdLog = path.join(fd, name)
                let r = await settle(WBatch([{ settings: { logFd: fdLog } }, item]))
                assert.ok(r.state === 'rejected', name)
                let fns = listLogs(fdLog)
                assert.strict.equal(fns.length, count, name)
                for (let fn of fns) {
                    assert.strict.equal(fs.readFileSync(path.join(fdLog, fn), 'utf8'), JSON.stringify(r.reason), name)
                }
            }
        })

        it('設定檔深層巢狀(10 萬層)照常解析, 不誤報為語法錯誤', async function() {
            let fp = path.join(mkdir('deep'), 'setting.json')
            fs.writeFileSync(fp, '['.repeat(100000) + ']'.repeat(100000), 'utf8')
            let r = await settle(WBatch(fp))
            assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
            assert.strict.equal(r.value[0], 'invalid prog')
        })

        it('設定檔讀取失敗: 以 Error 拒絕, 訊息為固定詞彙加錯誤碼而不帶路徑, 錯誤碼存於 code', async function() {
            let fp = path.join(mkdir('unreadable'), 'setting.json')
            fs.writeFileSync(fp, '[]', 'utf8')
            let ori = fs.readFileSync
            fs.readFileSync = function(p, ...rest) {
                if (p === fp) {
                    throw Object.assign(new Error(`EACCES: permission denied, open '${fp}'`), { code: 'EACCES' })
                }
                return ori.call(fs, p, ...rest)
            }
            let r
            try {
                r = await settle(WBatch(fp))
            }
            finally {
                fs.readFileSync = ori
            }
            assert.ok(r.state === 'rejected' && r.reason instanceof Error)
            assert.strict.equal(r.reason.message, 'failed to read the settings file (code EACCES)')
            assert.strict.equal(r.reason.code, 'EACCES')
        })

    })

    describe('R8 工作項之執行: 引數、編碼、時限與無法啟動之說明', function() {

        //印出收到之引數(JSON); 以 -- 隔開, 使空字串與以 - 開頭者皆原樣收到
        let ARGV = 'console.log(JSON.stringify(process.argv.slice(1)))'

        //啟動程式改由替身拋出指定錯誤碼, 供本機造不出之失敗; 回傳還原函數
        function failSpawn(code) {
            let ori = cp.spawn
            cp.spawn = () => {
                throw Object.assign(new Error('spawn failed'), { code })
            }
            return () => {
                cp.spawn = ori
            }
        }

        it('args 之各種給法: 空字串為一個空字串引數, 與 [\'\'] 相同; 未給則無引數', async function() {
            //無引數之 node 會等待標準輸入, 故記下啟動時收到之引數, 並改以 -v 實際執行
            let seen = []
            let ori = cp.spawn
            cp.spawn = (prog, args, opt) => {
                seen.push(args)
                return ori(prog, ['-v'], opt)
            }
            let r
            try {
                r = await settle(WBatch([
                    { prog: 'node', args: '' },
                    { prog: 'node', args: [''] },
                    { prog: 'node' },
                    { prog: 'node', args: [] },
                ]))
            }
            finally {
                cp.spawn = ori
            }
            assert.ok(r.state === 'resolved', `實際 ${r.state}`)
            assert.strict.deepEqual(r.value.slice(0, 4).map((v) => v.trim()), Array(4).fill(process.version))
            assert.strict.deepEqual(seen, [[''], [''], [], []])
        })

        it('args 為陣列: 各元素(含空字串、空白、數字)各為一個引數', async function() {
            let r = await settle(WBatch([{ prog: 'node', args: ['-e', ARGV, '--', 'a b', '', 3] }]))
            assert.strict.deepEqual(JSON.parse(r.value[0]), ['a b', '', '3'])
        })

        it('args 無效(非陣列亦非字串、元素無效、讀取即拋錯): 以錯誤文字記入, 其後照常執行', async function() {
            let { proxy, revoke } = Proxy.revocable([], {})
            revoke()
            let r = await settle(WBatch([
                { prog: 'node', args: { a: 1 } },
                { prog: 'node', args: ['-e', null] },
                { prog: 'node', args: proxy },
                progEcho('next'),
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
            assert.strict.deepEqual(r.value.slice(0, 3), [
                'invalid args: must be an array or a string',
                'invalid args[1]: must be a string or a valid number',
                'invalid args: must be an array or a string',
            ])
            assert.strict.equal(r.value[3].trim(), 'next')
        })

        it('輸出編碼: utf-8 之輸出不變; codeCmd 指定編碼者依其解碼; 非非空字串之 codeCmd 視為未給', async function() {
            let big5 = ['-e', 'process.stdout.write(Buffer.from([0xb4, 0xfa, 0xb8, 0xd5]))'] //「測試」之 big5
            let utf8 = ['-e', 'process.stdout.write("測試 ✓ 😀")']
            let r = await settle(WBatch([
                { prog: 'node', args: utf8 },
                { prog: 'node', args: utf8, codeCmd: 123 },
                { prog: 'node', args: big5, codeCmd: 'big5' },
                { prog: 'node', args: big5, codeCmd: 'cp950' },
                { prog: 'node', args: big5, codeCmd: 'utf8' },
            ]))
            assert.strict.deepEqual(r.value.slice(0, 5), ['測試 ✓ 😀', '測試 ✓ 😀', '測試', '測試', '\uFFFD\uFFFD\uFFFD\uFFFD'])
        })

        it('Windows 內建指令(系統字碼頁)之輸出於預設與無效之 codeCmd 下皆不出現取代字元, 內容與系統字碼頁解碼者相同', async function() {
            if (process.platform !== 'win32') {
                this.skip()
            }
            let args = ['/fi', 'PID eq 4', '/fo', 'csv'] //只列固定之系統行程(PID 4), 首列為在地化之標題
            let r = await settle(WBatch([
                { prog: 'ipconfig' },
                { prog: 'tasklist', args: ['/fi', 'PID eq 4', '/fo', 'list'] },
                { prog: 'tasklist', args, codeCmd: null },
                { prog: 'tasklist', args: '/?', codeCmd: '' },
                { prog: 'tasklist', args: '/?', codeCmd: 'system' },
            ]))
            assert.ok(r.state === 'resolved')
            for (let i = 0; i < 5; i++) {
                assert.ok(r.value[i].length > 20 && !/^(code|spawn)\[/.test(r.value[i]), `第 ${i} 項須執行成功: ${r.value[i].slice(0, 80)}`)
                assert.ok(!r.value[i].includes('\uFFFD'), `第 ${i} 項不得含取代字元`)
            }
            assert.strict.equal(r.value[3], r.value[4])
        })

        it('timeout: 逾時者結束並以 timeout 起首之文字記入, 其後照常執行', async function() {
            let r = await settle(WBatch([
                { prog: 'node', args: ['-e', 'setInterval(() => {}, 1000)'], timeout: 400 },
                progEcho('next'),
                { ...progEcho('in-time'), timeout: 60000 },
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state}`)
            assert.strict.equal(r.value[0], 'timeout[400ms]:\n')
            assert.strict.deepEqual(r.value.slice(1, 3).map((v) => v.trim()), ['next', 'in-time'])
        })

        it('讀標準輸入至結尾之程式: 啟動後標準輸入即關閉, 不給 timeout 亦正常結束且讀到 0 位元組', async function() {
            //給 30 秒之時限只為失敗時不留下等待中之程式; 其訊息以 timeout 起首, 與正常結束可分
            let code = 'let n = 0; process.stdin.on("data", (b) => { n += b.length }); process.stdin.on("end", () => { console.log("bytes=" + n) })'
            let r = await settle(WBatch([
                { prog: 'node', args: ['-e', code], timeout: 30000 },
                progEcho('next'),
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state}`)
            assert.strict.deepEqual(r.value.slice(0, 2).map((v) => v.trim()), ['bytes=0', 'next'])
        })

        it('timeout 為數字字串者與同值之數字相同: 照常限時', async function() {
            let r = await settle(WBatch(['400', 400].map((timeout) => ({ prog: 'node', args: ['-e', 'setInterval(() => {}, 1000)'], timeout }))))
            assert.strict.deepEqual(r.value.slice(0, 2), ['timeout[400ms]:\n', 'timeout[400ms]:\n'])
        })

        it('timeout 之上限為 2147483647: 恰為上限者照用, 超過者(含數字字串)視為未給而不限時', async function() {
            //實際採用之時限以 execProcess 所起計時器之延遲認定: 未限時者不起計時器
            let vs = [2147483647, '2147483647', 2147483648, '2147483648', 3000000000]
            let ori = globalThis.setTimeout
            let delays = []
            let r
            try {
                globalThis.setTimeout = (f, ms, ...rest) => {
                    delays.push(ms)
                    return ori(f, ms, ...rest)
                }
                r = await settle(WBatch(vs.map((timeout, i) => ({ ...progEcho(`u${i}`), timeout }))))
            }
            finally {
                globalThis.setTimeout = ori
            }
            assert.strict.deepEqual(r.value.slice(0, 5).map((v) => v.trim()), ['u0', 'u1', 'u2', 'u3', 'u4'])
            assert.strict.deepEqual(delays.filter((ms) => ms > GUARD_MS), [2147483647, 2147483647])
        })

        it('timeout 未給或無效(0、負數、非數字、Infinity)者不限時', async function() {
            let r = await settle(WBatch([undefined, null, 0, -1, 'abc', Infinity].map((timeout, i) => ({ ...progEcho(`t${i}`), timeout }))))
            assert.strict.deepEqual(r.value.slice(0, 6).map((v) => v.trim()), ['t0', 't1', 't2', 't3', 't4', 't5'])
        })

        it('找不到程式: 首兩行為錯誤碼, 末行說明找不到', async function() {
            let r = await settle(WBatch([{ prog: 'no-such-prog-for-unit-test' }]))
            assert.strict.equal(r.value[0], 'spawn[ENOENT]:\noperation failed (code ENOENT)\nprogram not found (on Windows, .bat and .cmd files such as npm must be run with cmd /c)')
        })

        it('不能直接執行者(權限不足、批次檔、非執行檔): 末行說明不能直接執行; 其他失敗不加說明', async function() {
            let tail = '\nprogram cannot be run directly (on Windows, .bat and .cmd files such as npm must be run with cmd /c)'
            for (let [code, t] of [['EACCES', tail], ['EINVAL', tail], ['EFTYPE', tail], ['EMFILE', ''], ['ENAMETOOLONG', '']]) {
                let restore = failSpawn(code)
                let r
                try {
                    r = await settle(WBatch([{ prog: 'node', args: '-v', codeCmd: 'utf8' }]))
                }
                finally {
                    restore()
                }
                assert.strict.equal(r.value[0], `spawn[${code}]:\noperation failed (code ${code})${t}`)
            }
            //程式自身之輸出含相同字樣者不加說明
            let r = await settle(WBatch([{ prog: 'node', args: ['-e', 'process.stdout.write("spawn[EINVAL]:");process.exitCode=3'] }]))
            assert.strict.equal(r.value[0], 'code[3]:\nspawn[EINVAL]:')
        })

        it('Windows 之 .bat: 直接執行者說明不能直接執行; README 之範例(cmd /c call)可執行, 路徑與引數含空白皆可', async function() {
            if (process.platform !== 'win32') {
                this.skip()
            }
            let fd = path.join(mkdir('bat'), 'my tasks')
            fs.mkdirSync(fd)
            let fpBat = path.join(fd, 'job.bat')
            fs.writeFileSync(fpBat, '@echo off\r\necho one=[%~1] two=[%~2]\r\n', 'utf8')
            //範例取自 README 本文, 只把其中之路徑換成本夾具
            let m = /^ {4}(\{ prog: 'cmd', .*\}),$/m.exec(fs.readFileSync('README.md', 'utf8').replaceAll('\r\n', '\n'))
            assert.ok(m !== null, 'README 須有 cmd 之範例')
            let item = JSON5.parse(m[1])
            assert.strict.deepEqual(item, { prog: 'cmd', args: ['/c', 'call', 'C:\\my tasks\\job.bat', 'first argument', 'second'] })
            item.args[2] = fpBat
            let r = await settle(WBatch([{ prog: fpBat }, item]))
            assert.ok(r.value[0].startsWith('spawn[EINVAL]:\n') && r.value[0].includes('\nprogram cannot be run directly '), r.value[0])
            assert.strict.equal(r.value[1].trim(), 'one=[first argument] two=[second]')
        })

    })

    describe('R9 行內輸入於呼叫當下讀為快照', function() {

        it('呼叫後修改、刪除、補上元素之鍵與陣列內容: 皆不影響本次執行', async function() {
            let fd = mkdir('snap')
            let fdLog = path.join(fd, 'logs')
            let echo = (s) => ['-e', `console.log(${JSON.stringify(s)})`]
            let inp = [
                { settings: { logFd: fdLog } },
                { prog: 'node', args: echo('value') }, //改值
                { prog: 'node', args: echo('inner') }, //改 args 之元素
                { prog: 'node', args: echo('deleted') }, //刪鍵
                { args: echo('added') }, //補上原本沒有之 prog
                { prog: 'node', args: ['-e', 'setTimeout(() => console.log("slow"), 300)'] }, //補上原本沒有之 timeout
                { prog: 'node', args: ['-e', 'process.stdout.write(Buffer.from("é"))'] }, //補上原本沒有之 codeCmd
            ]
            let pm = settle(WBatch(inp))
            inp[0].settings.logWhenSuccess = true
            inp[1].args = echo('CHANGED')
            inp[2].args[1] = 'console.log("CHANGED")'
            delete inp[3].prog
            delete inp[3].args
            inp[4].prog = 'node'
            inp[5].timeout = 1
            inp[6].codeCmd = 'latin1'
            inp.push(progEcho('PUSHED'))
            let r = await pm
            assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
            assert.strict.deepEqual(r.value.slice(0, -1).map((v) => v.trim()), ['value', 'inner', 'deleted', 'invalid prog', 'slow', 'é'])
            assert.strict.deepEqual(listLogs(fdLog), [], '呼叫後補上之 logWhenSuccess 不生效')
        })

        it('每個鍵只讀一次', async function() {
            let counts = {}
            let once = (name, o) => {
                let r = {}
                for (let k of Object.keys(o)) {
                    Object.defineProperty(r, k, {
                        enumerable: true,
                        get() {
                            counts[`${name}.${k}`] = (counts[`${name}.${k}`] || 0) + 1
                            return o[k]
                        },
                    })
                }
                return r
            }
            let fdLog = path.join(mkdir('once'), 'logs')
            let r = await settle(WBatch([
                once('set', { settings: once('in', { logFd: fdLog, logWhenSuccess: true, logWhenError: true }), prog: null }),
                once('run', { settings: null, prog: 'node', args: ['-e', 'console.log(1)'], codeCmd: 'utf8', timeout: 60000 }),
            ]))
            assert.ok(r.state === 'resolved', `實際 ${r.state} ${r.reason}`)
            assert.strict.equal(r.value[0].trim(), '1')
            assert.strict.deepEqual(counts, {
                'set.settings': 1,
                'set.prog': 1,
                'in.logFd': 1,
                'in.logWhenSuccess': 1,
                'in.logWhenError': 1,
                'run.settings': 1,
                'run.prog': 1,
                'run.args': 1,
                'run.codeCmd': 1,
                'run.timeout': 1,
            })
        })

        it('陣列之空位略過, 不記為 invalid prog(行為不變)', async function() {
            let inp = [progEcho('a')]
            inp[2] = progEcho('c')
            let r = await settle(WBatch(inp))
            assert.strict.deepEqual(r.value.slice(0, -1).map((v) => v.trim()), ['a', 'c'])
        })

    })

    describe('R6 同一行程同一秒內之下一次寫入由上次之後一號起試', function() {

        let restoreClock = null
        let restoreFs = null
        let w = null
        let touched = [] //本次呼叫查詢或寫入過之 log 檔名(不重複)

        beforeEach(function() {
            w = watch()
            restoreClock = freezeClock()
            let oris = {}
            for (let k of ['statSync', 'lstatSync', 'writeFileSync']) {
                oris[k] = fs[k]
                fs[k] = function(p, ...rest) {
                    let fn = path.basename(String(p))
                    if (/^(success|error)-.*\.log$/.test(fn) && !touched.includes(fn)) {
                        touched.push(fn)
                    }
                    return oris[k].call(fs, p, ...rest)
                }
            }
            restoreFs = () => {
                Object.assign(fs, oris)
            }
        })

        afterEach(function() {
            restoreFs()
            restoreClock()
            w.restore()
        })

        async function write(fdLog) {
            touched = []
            let r = await settle(WBatch([{ settings: { logFd: fdLog, logWhenSuccess: true } }]))
            assert.ok(r.state === 'resolved')
            return touched
        }

        it('第 k 次只碰第 k 號之檔(次數不隨既有檔數增加); 另一資料夾與另一類型各自由無序號起', async function() {
            let fd = mkdir('seqnext')
            let fdLog = path.join(fd, 'logs')
            for (let k = 1; k <= 12; k++) {
                assert.strict.deepEqual(await write(fdLog), [`success-${TS}${k === 1 ? '' : `_${k}`}.log`])
            }
            assert.strict.equal(listLogs(fdLog).length, 12)
            assert.strict.deepEqual(await write(path.join(fd, 'other')), [`success-${TS}.log`])
            touched = []
            await settle(WBatch([{ settings: { logFd: fdLog } }, revoked()]))
            assert.strict.deepEqual(touched, [`error-${TS}.log`])
        })

        it('同一資料夾之相對與絕對路徑、有無尾端分隔字元共用序號', async function() {
            let fdLog = path.join(mkdir('seqrel'), 'logs')
            await write(path.relative(process.cwd(), fdLog))
            assert.strict.deepEqual(await write(fdLog), [`success-${TS}_2.log`])
            assert.strict.deepEqual(await write(fdLog + path.sep), [`success-${TS}_3.log`])
        })

        it('換秒後由無序號起; 時鐘撥回原秒時仍不覆蓋既有檔', async function() {
            let fdLog = path.join(mkdir('seqsec'), 'logs')
            await write(fdLog)
            await write(fdLog)
            let FD = globalThis.Date
            globalThis.Date = class extends FD {

                constructor(...args) {
                    if (args.length === 0) {
                        super(FD.now() + 1000)
                    }
                    else {
                        super(...args)
                    }
                }

                static now() {
                    return FD.now() + 1000
                }

            }
            try {
                assert.strict.deepEqual(await write(fdLog), ['success-20261219123457.log'])
            }
            finally {
                globalThis.Date = FD
            }
            let olds = listLogs(fdLog)
            assert.strict.deepEqual(await write(fdLog), [`success-${TS}.log`, `success-${TS}_2.log`, `success-${TS}_3.log`])
            assert.strict.deepEqual(listLogs(fdLog), [...olds, `success-${TS}_3.log`].sort())
        })

        it('下一號已被他行程占用: 不覆蓋, 改用再下一號', async function() {
            let fdLog = path.join(mkdir('seqother'), 'logs')
            await write(fdLog)
            fs.writeFileSync(path.join(fdLog, `success-${TS}_2.log`), 'other', 'utf8')
            assert.strict.deepEqual(await write(fdLog), [`success-${TS}_2.log`, `success-${TS}_3.log`])
            assert.strict.equal(fs.readFileSync(path.join(fdLog, `success-${TS}_2.log`), 'utf8'), 'other')
        })

        it('寫入失敗者不記序號, 下一次仍由原號起', async function() {
            let fdLog = path.join(mkdir('seqfail'), 'logs')
            let ori = fs.writeFileSync
            fs.writeFileSync = () => {
                throw Object.assign(new Error('denied'), { code: 'EACCES' })
            }
            try {
                await write(fdLog)
            }
            finally {
                fs.writeFileSync = ori
            }
            assert.strict.equal(w.errs.length, 1)
            assert.strict.deepEqual(await write(fdLog), [`success-${TS}.log`])
        })

        it('本行程已用至上限 _1000: 再寫只試上限一次, 回報失敗而不覆蓋', async function() {
            let fdLog = path.join(mkdir('seqcap'), 'logs')
            fs.mkdirSync(fdLog)
            for (let i = 1; i <= 999; i++) {
                fs.writeFileSync(path.join(fdLog, `success-${TS}${i === 1 ? '' : `_${i}`}.log`), 'old', 'utf8')
            }
            await write(fdLog)
            assert.strict.deepEqual(w.errs, [])
            let last = fs.readFileSync(path.join(fdLog, `success-${TS}_1000.log`), 'utf8')
            assert.strict.deepEqual(await write(fdLog), [`success-${TS}_1000.log`])
            assert.strict.deepEqual(w.errs, ['failed to output success: invalid fp: must not already exist'])
            assert.strict.equal(fs.readFileSync(path.join(fdLog, `success-${TS}_1000.log`), 'utf8'), last)
            assert.strict.equal(listLogs(fdLog).length, 1000)
        })

    })

})
