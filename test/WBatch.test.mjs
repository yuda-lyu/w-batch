import fs from 'fs'
import cp from 'child_process'
import assert from 'assert'
import _ from 'lodash-es'
import w from 'wsemi'
// import WBatch from '../src/WBatch.mjs'


function isWindows() {
    return process.platform === 'win32'
}


describe('WBatch', function() {

    //check
    if (!isWindows()) {
        return
    }

    //執行 bin/wbat.exe 並讀回本次新增之 log, 不論成敗皆刪除 log 資料夾
    function test() {
        let olds = fs.existsSync('./testLog') ? fs.readdirSync('./testLog') : []
        try {

            let r = cp.spawnSync('./bin/wbat.exe', ['./bin/setting.json'], { encoding: 'utf8', windowsHide: true })
            // console.log('r', r)

            let vfps = _.reject(w.fsTreeFolder('./testLog', { levelLimit: 1 }), (v) => olds.includes(v.name))
            // console.log('vfps', vfps)

            let vfp = _.last(vfps)

            let j = fs.readFileSync(vfp.path, 'utf8')
            let o = JSON.parse(j)
            // console.log('o', o)

            return { status: r.status, names: _.map(vfps, 'name'), items: o }
        }
        finally {
            w.fsDeleteFolder('./testLog')
        }
    }

    it('exec', function() {
        //bin/setting.json: 開啟成功 log, 執行 node -v
        let r = test()
        assert.strict.equal(r.status, 0)
        assert.strict.equal(r.names.length, 1)
        assert.strict.match(r.names[0], /^success-\d{14}\.log$/)
        assert.strict.equal(r.items.length, 2)
        assert.strict.match(r.items[0].trim(), /^v\d+\.\d+\.\d+$/) //工作項之輸出; 執行失敗者為錯誤文字而不符
        assert.strict.match(r.items[1], /^finish at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
    })

})
