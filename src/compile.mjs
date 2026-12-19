import wbat from './WBatch.mjs'


let get = (v, i) => {
    let r = null
    try {
        r = v[i]
    }
    catch (err) {}
    return r
}

//argv, 第0個為nodejs, 第1個為compile.js, 之後才是參數
let argv = process.argv

//fpSetting
let fpSetting = get(argv, 2, null)

//check, 批次未能完成(未給設定檔路徑、WBatch reject)者離開碼設為1, 供排程判定失敗; 用exitCode而不呼叫exit, 使輸出寫完
if (!fpSetting) {
    console.log('invalid file path for settings')
    process.exitCode = 1
}
else {
    wbat(fpSetting)
        .then((msg) => {
            console.log(msg)
        })
        .catch((err) => {
            console.log(err)
            process.exitCode = 1
        })
}


//node sea還不能打包*.mjs檔, 且只能嵌入單一standalone檔, 故須先用rollup編譯成js
//因流程較為繁瑣, 須使用script.txt內指令進行編譯
