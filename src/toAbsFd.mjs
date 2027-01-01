import path from 'path'


//reFullWin, Windows之完整路徑: 磁碟代號加分隔字元, 或以兩個分隔字元起首(UNC、\\?\)
let reFullWin = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/


//toAbsFd, 相對之資料夾路徑接於當下之工作目錄而為絕對路徑(使呼叫當下定案); 只作字串相接, 不以path.join、path.resolve處理所給之路徑: 其以字面化簡'..', 遇連結時會指到另一處
//  Windows之'\a'依工作目錄所在之磁碟(或分享), 'D:a'依該磁碟之目前資料夾; 完整路徑與取不到工作目錄者原樣
function toAbsFd(fd, p = path) {
    let win = p.sep === '\\'
    if (win ? reFullWin.test(fd) : fd.startsWith('/')) {
        return fd
    }

    //anchor, Windows之相對路徑可帶磁碟代號('D:')或根分隔字元('\'), 基準依之; rest為其後之部分
    let [, anchor = '', rest] = win ? /^([A-Za-z]:|[\\/])?([\s\S]*)$/.exec(fd) : [fd, '', fd]

    let base
    try {
        base = p.resolve(anchor || '.')
    }
    catch (err) {
        return fd
    }
    return base.endsWith(p.sep) ? `${base}${rest}` : `${base}${p.sep}${rest}`
}


export default toAbsFd
