# w-batch
A batch tool.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-batch.svg?style=flat)](https://npmjs.org/package/w-batch) 
[![license](https://img.shields.io/npm/l/w-batch.svg?style=flat)](https://npmjs.org/package/w-batch) 
[![npm download](https://img.shields.io/npm/dt/w-batch.svg)](https://npmjs.org/package/w-batch) 
[![npm download](https://img.shields.io/npm/dm/w-batch.svg)](https://npmjs.org/package/w-batch) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-batch.svg)](https://www.jsdelivr.com/package/npm/w-batch)

## 定位
依設定檔批次執行外部程式並記錄log之工具

## 何時用 / 不適用
- 適用:以一個設定陣列或JSON5設定檔描述多個外部程式,依序執行並收集輸出
- 適用:由作業系統排程呼叫(可編譯為執行檔),並可把執行結果(含失敗程式之錯誤文字)寫成log檔(須給`settings.logFd`與`logWhenSuccess: true`)
- 不適用:本套件不含排程器,各程式循序執行、不平行
- 不適用:檔案備份與過期清理請用`w-backup`;排程任務之狀態紀錄與告警請用`w-sysstate`

## API 一覽
<!-- wpt:api:start files=WBatch.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WBatch | inp, [inp[].settings], [inp[].prog], [inp[].args] | 背景執行程序 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
> **Note:** `w-batch` can be compiled into an executable file by using `sea`. 

```alias
npm i w-batch
```

> **Run for windows:**
```
path/to/wbat.exe path/to/setting.json
```
The exit code is `1` when the batch cannot be completed (no settings path, or the Promise of `WBatch` rejects: settings file missing or unreadable, invalid input, invalid `logFd`), and `0` when it finishes. A program item that fails is recorded in the result and does not change the exit code. A settings path that is a link is judged by what it points to.

## 用法

```alias
import WBatch from 'w-batch'

let msg = await WBatch([
    { prog: 'node', args: '-v' },
    { prog: 'node', args: ['-e', 'console.log(1 + 2)'] },
])
console.log(msg) //依序為各程式之輸出與完成時間
```

## Usage
`WBatch(inp)` takes an array of setting items and program items (or the path of a JSON5 file holding that array), processes all setting items first, then runs the program items one after another. It returns a Promise: it resolves with the outputs of the program items followed by `finish at <time>`, and rejects with an error message.

```alias
import WBatch from 'w-batch'

let inp = [
    {
        settings: {
            logFd: '/path/to/logs',
            logWhenSuccess: true,
            logWhenError: true,
        },
    },
    {
        prog: 'node',
        args: '-v',
    },
]
let msg = await WBatch(inp)
console.log(msg)
```

### Input shape
The input must be a non-empty array, whether it is given inline or read from the settings file (a non-empty string given inline is taken as the path of that file). An empty array, an array holding only one empty element (`[null]`, `['']`, `[{}]`, `[[]]`, `[NaN]`), or any other value (an object, including `{}` and an object that maps keys to items; a number, `null`, a boolean, `undefined`; in a settings file also a string) rejects with `input is not a string for path of json file or not an array for settings` before any setting is applied or any program runs. An invalid item inside a valid array (not an object, or a missing or invalid `prog`) does not reject: `invalid prog` is added to the result instead. A settings file that is missing or cannot be parsed rejects with its own message (`input path is not file`, or the parse error).

### Settings
Settings belong to the call that received them: nothing is kept for later calls, and calls running at the same time do not affect each other. A call that gives no settings writes no log.

| key | default | description |
|---|---|---|
| `logFd` | none (no log is written) | Folder for the log files `success-<time>.log` and `error-<time>.log`, created if missing. A relative path is resolved from the working directory of the process, so give an absolute path when the batch is started by a scheduler. Once given (not `undefined` or `null`), it must be a non-empty string without a NUL character and must not be an existing file (a link is judged by what it points to); otherwise the call rejects with `invalid settings.logFd: must be a non-empty string`, `invalid settings.logFd: must not contain a NUL character` or `invalid settings.logFd: must be a folder path, not an existing file`, before any program runs, wherever the setting item is placed in the array. |
| `logWhenSuccess` | `false` | Write the success log. A non-boolean value is ignored. |
| `logWhenError` | `true` | Write the error log when the call rejects. A non-boolean value is ignored. |

### Log file names
`<time>` is the local time to the second (`YYYYMMDDHHmmss`). An existing file is never overwritten: when the name is already taken (for example a second log of the same type within the same second, from this or another process), the next free name of `<type>-<time>_2.log`, `<type>-<time>_3.log`, … up to `_1000` is used. If all of them exist, the log write counts as failed.

### Log failures
Writing a log file never changes the result of the batch: the programs have already run, so the Promise still resolves or rejects with the same value, and it always settles. A failed write is reported with `console.error('failed to output <success|error>: <reason>')` (the report itself never throws); a successful write is reported with `console.log('output <success|error> to: <absolute path>')`.

When a call rejects because a later setting item is invalid (for example a bad `logFd`), the error log is still written to the folder of a valid `logFd` given earlier in the same call, unless `logWhenError` is `false`.

## Breaking changes
### Later than 1.0.96
- On Windows, no log is written to a `logFd` with a part that ends with a dot or a space, or that is a reserved device name without an extension (`CON`, `NUL`, `COM1`, …). The programs run and the result is the same, and `failed to output <type>: invalid fp: must not contain a name that is reserved on Windows or ends with a dot or space` is written to stderr. Before, the folder was created, but most other programs could not open or delete it. Give the folder another name.

### Later than 1.0.95
- A settings file that cannot be parsed now rejects with an `Error` whose message is `invalid inp: must be a valid JSON5 file (line <line>, column <column>)`. Before, it was the `SyntaxError` of the parser, whose message contains a character of the file.

### Later than 1.0.90
- A log file no longer replaces an existing one. Before, a second log of the same type within the same second overwrote the first; now it is written as `<type>-<time>_2.log` (then `_3`, …). Code that matches log names with `^(success|error)-\d{14}\.log$` has to accept the optional `_<number>` suffix.
- `wbat.exe` exits with code `1` when the batch cannot be completed (see Run for windows). Before, it exited with `0` in these cases too.
- A `logFd` containing a NUL character now rejects before any program runs. Before, the programs ran and only the log write failed.
- Links are now followed: a settings file that is a link to a file is read (before: `input path is not file`), and a `logFd` that is a link to a file is rejected before any program runs (before: the programs ran and only the log write failed).

### 1.0.80
- Settings are no longer kept between calls. Before, `logFd`, `logWhenSuccess` and `logWhenError` stayed in module variables, so a later call that gave no settings (or only some) reused the earlier values, and an error log of a call that failed before reading its settings (e.g. an unreadable settings file) went to the folder of an earlier call. Each call now starts from the defaults above; give the settings in every call.
- A `logFd` that was given but is not a non-empty string (number, boolean, object, array, `''`), or is an existing file, now rejects before any program runs. Before, a non-string or empty `logFd` was ignored silently (no log was written), and an existing file made the Promise never settle (and raised an unhandled rejection) after the programs had run.
- The content of a settings file is now checked in the same place and with the same message as an inline array (see Input shape). Before, a settings file holding `[]` or `{}` resolved with only `finish at <time>`, one holding `[null]`, `['']` or `[{}]` resolved with `invalid prog` and `finish at <time>`, a file holding an object that maps keys to items ran those items (an undocumented form, now rejected), and a file holding a string, number, `null` or boolean rejected with the message `invalid rs: must be an array or an object`, while the same values given inline rejected with `input is not a string for path of json file or not an array for settings`. Settings files should hold an array of items, as documented.
- A failed log write no longer leaves the Promise pending: it is reported with `console.error` and the result of the batch is returned unchanged. The `output <type> to:` line is now printed after the file is written instead of before.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-batch/WBatch.html).
