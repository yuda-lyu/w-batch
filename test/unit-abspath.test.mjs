import assert from 'assert/strict'
import path from 'path'
import toAbsFd from '../src/toAbsFd.mjs'


//需求(帳本R10): logFd之相對路徑於呼叫當下接上工作目錄, 只作字串相接(所給者之'..'不以字面化簡), 指向之項目與作業系統解析原字串者相同
//posix語意以注入path.posix與替換process.cwd驗, 不依執行平台
describe('unit-abspath', function() {

    //withCwd, 以指定之工作目錄(或拋錯)執行fn, 只替換process.cwd而不切換目錄
    let withCwd = (cwd, fn) => {
        let org = process.cwd
        process.cwd = () => {
            if (cwd === null) {
                throw new Error('ENOENT: uv_cwd')
            }
            return cwd
        }
        try {
            return fn()
        }
        finally {
            process.cwd = org
        }
    }

    //用少見之磁碟代號: 磁碟相對者先看各磁碟之目前資料夾(環境變數=Q:), 無者才用工作目錄
    let win = (fd, cwd = 'Q:\\work') => withCwd(cwd, () => toAbsFd(fd, path.win32))
    let posix = (fd, cwd = '/work') => withCwd(cwd, () => toAbsFd(fd, path.posix))

    it('win32: 相對者接於工作目錄之後, 所給之部分逐字保留', function() {
        assert.strictEqual(win('log\\'), 'Q:\\work\\log\\')
        assert.strictEqual(win('./log/'), 'Q:\\work\\./log/')
        assert.strictEqual(win('.\\'), 'Q:\\work\\.\\')
        assert.strictEqual(win('lnk\\..\\log\\'), 'Q:\\work\\lnk\\..\\log\\')
        assert.strictEqual(win('..\\C\\'), 'Q:\\work\\..\\C\\')
    })

    it('win32: 工作目錄本身以分隔字元結尾者(磁碟根)不重覆分隔字元', function() {
        assert.strictEqual(win('log\\', 'Q:\\'), 'Q:\\log\\')
    })

    it('win32: 只帶根分隔字元者依工作目錄所在之磁碟或分享', function() {
        assert.strictEqual(win('\\a\\'), 'Q:\\a\\')
        assert.strictEqual(win('/a/'), 'Q:\\a/')
        assert.strictEqual(win('\\a\\', '\\\\host\\share\\dir'), '\\\\host\\share\\a\\')
        assert.strictEqual(win('log\\', '\\\\host\\share\\dir'), '\\\\host\\share\\dir\\log\\')
    })

    it('win32: 磁碟相對者依該磁碟之目前資料夾', function() {
        assert.strictEqual(win('Q:a\\'), 'Q:\\work\\a\\')
        assert.strictEqual(win('R:a\\'), 'R:\\a\\') //該磁碟無目前資料夾且工作目錄不在其上者為其根
    })

    it('win32: 完整路徑原樣', function() {
        for (let fd of ['E:\\x\\..\\a\\', 'e:/x/./a/', '\\\\host\\share\\a\\', '//host/share/a/', '\\\\?\\C:\\a\\']) {
            assert.strictEqual(win(fd), fd)
        }
    })

    it('posix: 相對者接於工作目錄之後, ".."與反斜線保留; 絕對路徑原樣', function() {
        assert.strictEqual(posix('log/'), '/work/log/')
        assert.strictEqual(posix('lnk/../log/'), '/work/lnk/../log/')
        assert.strictEqual(posix('C:a/'), '/work/C:a/')
        assert.strictEqual(posix('a\\b/'), '/work/a\\b/')
        assert.strictEqual(posix('log/', '/'), '/log/')
        assert.strictEqual(posix('/x/../a/'), '/x/../a/')
    })

    it('取不到工作目錄時原樣回傳, 不拋錯', function() {
        assert.strictEqual(win('log\\', null), 'log\\')
        assert.strictEqual(posix('log/', null), 'log/')
    })

    it('未給path者用執行平台之path', function() {
        let fd = `log${path.sep}`
        assert.strictEqual(toAbsFd(fd), `${process.cwd()}${path.sep}${fd}`)
    })

})
