//子行程: 於甲夾呼叫WBatch後立即切換工作目錄至乙夾(工作目錄為行程層級之狀態, 不在測試行程內切換)
//用法: node lateChdirChild.mjs <甲夾> <乙夾> <inp之JSON>; 結果以JSON印於標準輸出之最末列(寫log之回報在其前)
import WBatch from '../../src/WBatch.mjs'


let [fdA, fdB, jInp] = process.argv.slice(2)


process.chdir(fdA)
let pm = WBatch(JSON.parse(jInp))
process.chdir(fdB) //呼叫後立即切換, 其間沒有任何等待
let r = await pm.then((v) => ({ ok: v }), (err) => ({ err: String(err) }))
process.stdout.write(`\n${JSON.stringify(r)}\n`)
