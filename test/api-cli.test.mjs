import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import assert from 'assert'


//本檔測命令列進入點 src/compile.mjs(編譯為 wbat.exe 之原始碼)之離開碼與輸出, 依規則帳本 R7
//夾具一律在 test/_tmp/api-cli/, 測完即刪


let FX = path.resolve('test/_tmp/api-cli')


function run(...args) {
    let r = cp.spawnSync(process.execPath, ['src/compile.mjs', ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
    return { status: r.status, out: r.stdout }
}


function setting(name, text) {
    let fp = path.join(FX, name)
    fs.writeFileSync(fp, text, 'utf8')
    return fp
}


describe('wbat 命令列(src/compile.mjs)', function() {

    before(function() {
        fs.rmSync(FX, { recursive: true, force: true })
        fs.mkdirSync(FX, { recursive: true })
    })

    after(function() {
        fs.rmSync(FX, { recursive: true, force: true })
    })

    it('未給設定檔路徑: 印出說明, 離開碼 1', function() {
        let r = run()
        assert.strict.equal(r.out.trim(), 'invalid file path for settings')
        assert.strict.equal(r.status, 1)
    })

    it('設定檔不存在: 印出原因, 離開碼 1', function() {
        let r = run(path.join(FX, 'notexist.json'))
        assert.strict.equal(r.out.trim(), 'input path is not file')
        assert.strict.equal(r.status, 1)
    })

    it('設定檔無法解析: 印出固定訊息(只帶行列), 離開碼 1', function() {
        let r = run(setting('bad.json', '{ bad'))
        assert.strict.equal(r.out.split(/\r?\n/)[0], 'Error: invalid inp: must be a valid JSON5 file (line 1, column 6)')
        assert.strict.equal(r.status, 1)
    })

    it('設定檔內容為無效形狀: 印出固定訊息, 離開碼 1', function() {
        let r = run(setting('empty.json', '[]'))
        assert.strict.equal(r.out.trim(), 'input is not a string for path of json file or not an array for settings')
        assert.strict.equal(r.status, 1)
    })

    it('設定項之 logFd 無效: 印出固定訊息, 離開碼 1', function() {
        let r = run(setting('badfd.json', JSON.stringify([{ settings: { logFd: 123 } }, { prog: 'node', args: '-v' }])))
        assert.strict.equal(r.out.trim(), 'invalid settings.logFd: must be a non-empty string')
        assert.strict.equal(r.status, 1)
    })

    it('同一元素同時給 settings 與 prog: 印出固定訊息, 離開碼 1', function() {
        let r = run(setting('both.json', JSON.stringify([{ settings: {}, prog: 'node', args: '-v' }])))
        assert.strict.equal(r.out.trim(), 'invalid inp[0]: must not have both settings and prog')
        assert.strict.equal(r.status, 1)
    })

    it('批次完成: 印出各工作項之輸出, 離開碼 0', function() {
        let r = run(setting('ok.json', JSON.stringify([{ prog: 'node', args: ['-e', 'console.log(42)'] }])))
        assert.ok(r.out.includes('42') && r.out.includes('finish at '), r.out.slice(0, 100))
        assert.strict.equal(r.status, 0)
    })

    it('工作項執行失敗只記入結果, 批次仍完成, 離開碼 0(行為不變)', function() {
        let r = run(setting('progfail.json', JSON.stringify([{ prog: 'node', args: ['-e', 'process.exit(3)'] }])))
        assert.ok(r.out.includes('finish at '), r.out.slice(0, 200))
        assert.strict.equal(r.status, 0)
    })

})
