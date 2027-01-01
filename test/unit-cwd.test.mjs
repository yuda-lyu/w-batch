//相對路徑與工作目錄於呼叫當下定案(帳本R10): logFd之相對路徑與各工作項程式之工作目錄依呼叫當下, 其後切換工作目錄不影響
import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import crypto from 'crypto'
import assert from 'assert/strict'
import { fileURLToPath } from 'url'
import WBatch from '../src/WBatch.mjs'


describe('unit-cwd', function() {

    let FX = path.resolve('test/_tmp/unit-cwd')
    let child = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools', 'lateChdirChild.mjs')

    before(function() {
        fs.rmSync(FX, { recursive: true, force: true })
    })

    after(function() {
        fs.rmSync(FX, { recursive: true, force: true })
    })

    //snapshot, 夾內各項目之相對路徑、大小、修改時間與內容雜湊
    let snapshot = (fd) => fs.readdirSync(fd, { recursive: true }).sort().map((name) => {
        let s = fs.statSync(path.join(fd, name))
        if (!s.isFile()) {
            return `${name}/`
        }
        return `${name} ${s.size} ${s.mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(fd, name))).digest('hex')}`
    })

    //prepare, 甲、乙兩夾皆有log/、sub/與同名之檔
    let prepare = (name) => {
        let A = path.join(FX, name, 'A')
        let B = path.join(FX, name, 'B')
        for (let fd of [A, B]) {
            fs.mkdirSync(path.join(fd, 'log'), { recursive: true })
            fs.mkdirSync(path.join(fd, 'sub'), { recursive: true })
        }
        fs.writeFileSync(path.join(B, 'log', 'keep.txt'), 'VICTIM')
        return { A, B }
    }

    //run, 於子行程呼叫後立即切換工作目錄
    let run = (A, B, inp) => {
        let r = cp.spawnSync(process.execPath, [child, A, B, JSON.stringify(inp)], { encoding: 'utf8', timeout: 60000, windowsHide: true })
        assert.equal(r.status, 0, r.stderr)
        return JSON.parse(r.stdout.trim().split('\n').at(-1))
    }

    //logs, 夾內指定類型之log內容
    let logs = (fd, type = 'success') => {
        if (!fs.existsSync(fd)) {
            return []
        }
        return fs.readdirSync(fd).filter((v) => v.startsWith(`${type}-`)).map((v) => JSON.parse(fs.readFileSync(path.join(fd, v), 'utf8')))
    }

    //printCwd, 印出其工作目錄之工作項
    let printCwd = (prog = 'node') => ({ prog, args: ['-e', 'process.stdout.write(process.cwd())'] })

    let settings = (logFd) => ({ settings: { logFd, logWhenSuccess: true } })

    for (let [name, logFd, sub] of [
        ['裸名', 'log', 'log'],
        ['以./起首', './log', 'log'],
        ['帶結尾分隔字元', 'log/', 'log'],
        ['點', '.', '.'],
        ['上層之同層', '../C', '../C'],
        ['尚不存在者', 'new/deep', 'new/deep'],
    ]) {
        it(`logFd為相對路徑(${name}): 呼叫後立即切換工作目錄, log仍寫至呼叫當下之工作目錄下, 另一夾不變`, function() {
            let { A, B } = prepare(`inline-${sub.replace(/\W/g, '_')}-${logFd.length}`)
            let before_ = snapshot(B)

            let r = run(A, B, [settings(logFd), printCwd(), printCwd()])

            assert.deepEqual(r.ok.slice(0, 2), [A, A]) //兩項工作皆於呼叫當下之工作目錄執行
            assert.deepEqual(snapshot(B), before_)
            let found = logs(path.resolve(A, sub))
            assert.equal(found.length, 1)
            assert.deepEqual(found[0].slice(0, 2), [A, A])
        })
    }

    it('設定檔以相對路徑給、其內logFd為相對路徑: 皆依呼叫當下之工作目錄', function() {
        let { A, B } = prepare('file')
        fs.writeFileSync(path.join(A, 'set.json5'), JSON.stringify([settings('log'), printCwd()]))
        fs.writeFileSync(path.join(B, 'set.json5'), JSON.stringify([settings('log'), { prog: 'node', args: ['-v'] }]))
        let before_ = snapshot(B)

        let r = run(A, B, 'set.json5')

        assert.equal(r.ok[0], A)
        assert.deepEqual(snapshot(B), before_)
        assert.equal(logs(path.join(A, 'log')).length, 1)
    })

    it('相對之prog(第2項): 依呼叫當下之工作目錄找程式', function() {
        let { A, B } = prepare('prog')
        let prog = path.relative(A, process.execPath)

        let r = run(A, B, [printCwd(), printCwd(prog)])

        assert.deepEqual(r.ok.slice(0, 2), [A, A])
    })

    it('設定項無效而reject: error log寫至呼叫當下之工作目錄下, reject訊息不變', function() {
        let { A, B } = prepare('error')
        let before_ = snapshot(B)

        let r = run(A, B, [settings('log'), { settings: { logFd: 123 } }])

        assert.deepEqual(r, { err: 'invalid settings.logFd: must be a non-empty string' })
        assert.deepEqual(snapshot(B), before_)
        assert.deepEqual(logs(path.join(A, 'log'), 'error'), ['invalid settings.logFd: must be a non-empty string'])
    })

    it('logFd為絕對路徑: 寫至該處', function() {
        let { A, B } = prepare('abs')
        let before_ = snapshot(B)

        let r = run(A, B, [settings(path.join(A, 'log')), printCwd()])

        assert.equal(r.ok[0], A)
        assert.deepEqual(snapshot(B), before_)
        assert.equal(logs(path.join(A, 'log')).length, 1)
    })

    it('取不到工作目錄時: 工作照常執行(不指定子行程之工作目錄)', async function() {
        let cwd = process.cwd
        process.cwd = () => {
            throw Object.assign(new Error('ENOENT: uv_cwd'), { code: 'ENOENT' })
        }
        let r
        try {
            r = await WBatch([{ prog: 'node', args: ['-e', 'process.stdout.write("ran")'] }])
        }
        finally {
            process.cwd = cwd
        }
        assert.equal(r[0], 'ran')
    })

})
