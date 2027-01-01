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
| WBatch | inp, [inp[].settings], [inp[].prog], [inp[].args], [inp[].codeCmd], [inp[].timeout] | 背景執行程序 |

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
The input must be a non-empty array, whether it is given inline or read from the settings file (a non-empty string given inline is taken as the path of that file). An empty array, an array holding only one empty element (`[null]`, `['']`, `[{}]`, `[[]]`, `[NaN]`), or any other value (an object, including `{}` and an object that maps keys to items; a number, `null`, a boolean, `undefined`; in a settings file also a string) rejects with `input is not a string for path of json file or not an array for settings` before any setting is applied or any program runs. An invalid item inside a valid array (not an object, or a missing or invalid `prog`) does not reject: `invalid prog` is added to the result instead. A settings file that is missing, unreadable or cannot be parsed rejects with its own message (`input path is not file`, `failed to read the settings file (code <code>)`, or the parse error).

An item whose `settings` is given (not `undefined` or `null`) is a setting item. If `settings` is not a plain object (an array, a function or an instance of a class is not one), or the same item also has a `prog`, the call rejects with `invalid inp[<index>].settings: must be an object` or `invalid inp[<index>]: must not have both settings and prog` before any program runs.

An inline array is read completely when `WBatch` is called, and so is a settings file. Changing the array, its items or the file afterwards does not affect the running batch.

### Program items

| key | default | description |
|---|---|---|
| `prog` | (required) | Name or path of the program. |
| `args` | no arguments | A string (also an empty one) is one argument. Give an array for several arguments. |
| `codeCmd` | `'auto'` | Encoding of the output of the program. `'auto'` reads it as UTF-8 and switches to the system code page when the output is not valid UTF-8, as with most commands built into Windows. An encoding can be given by name (`'utf8'`, `'big5'`, `'cp950'`, …). A value that is not a non-empty string is ignored; an encoding name that is not supported is read as UTF-8. |
| `timeout` | none (no limit) | Time limit in milliseconds: a number greater than 0 and at most 2147483647, or such a number as a decimal string (`'5000'`). A program that takes longer is ended together with the programs it started, `timeout[<ms>ms]:` and its output so far are added to the result, and the next item runs. Any other value, including a larger number, is ignored (no limit). |

A program gets no input: its standard input is closed right after it starts, so a program that reads standard input until it ends finishes normally. The batch waits for every program to finish; give an item that may never finish a `timeout`.

Every program runs in the working directory that the process has when `WBatch` is called; a relative `prog` and relative paths in `args` are resolved there. Changing the working directory of the process while the batch runs has no effect.

Programs are started directly, without a shell. When one cannot be started, the text added to the result starts with `spawn[<code>]:`. In two cases a last line tells the reason: the program was not found (`program not found …`; code `ENOENT`), or it was found but cannot be started this way (`program cannot be run directly …`; codes `EACCES`, `EFTYPE` and `EINVAL`). With any other code, such as `EMFILE`, there is no such line. On Windows, `.bat` and `.cmd` files, including `npm`, cannot be started directly. Run them with `cmd` and `/c`; `call` keeps paths and arguments with spaces intact:

```alias
let msg = await WBatch([
    { prog: 'cmd', args: ['/c', 'call', 'C:\\my tasks\\job.bat', 'first argument', 'second'] },
])
```

`cmd` gives characters such as `&`, `%`, `^` and `|` in the arguments a meaning of their own, so do not pass text from outside this way.

### Settings
Settings belong to the call that received them: nothing is kept for later calls, and calls running at the same time do not affect each other. A call that gives no settings writes no log.

| key | default | description |
|---|---|---|
| `logFd` | none (no log is written) | Folder for the log files `success-<time>.log` and `error-<time>.log`, created if missing. A relative path is resolved from the working directory that the process has when `WBatch` is called (changing it later has no effect), so give an absolute path when the batch is started by a scheduler. Once given (not `undefined` or `null`), it must be a folder that can hold a log file; otherwise the call rejects (see Check of the log folder). |
| `logWhenSuccess` | `false` | Write the success log. A non-boolean value is ignored. |
| `logWhenError` | `true` | Write the error log when the call rejects. A non-boolean value is ignored. |

### Check of the log folder
A given `logFd` is checked before any program runs, wherever the setting item is placed in the array. Nothing is created by the check. A `logFd` that cannot hold a log file rejects with `invalid settings.logFd: ` and one of these texts:

- `must be a non-empty string`
- `must not contain a NUL character`
- `must be under a folder`: the path itself, or a folder above it, is an existing file or a link to something that does not exist. A link is judged by what it points to, and separators at the end are ignored.
- `must not contain a blank path segment`: a part of the path is made only of spaces.
- `must not contain a name that is reserved on Windows or ends with a dot or space` (Windows only): a part of the path, other than `.` and `..`, ends with a dot or a space, or is a device name without an extension (`CON`, `NUL`, `COM1`, …).
- `must not contain a parent folder name with control characters or <>:"|?*` (Windows only)

A few other forms that cannot hold a log file, such as two backslashes or (on Windows) `/` alone, reject with a text of the same style. Permissions and free space are not checked; a log that cannot be written for such a reason is reported as described in Log failures.

### Log file names
`<time>` is the local time to the second (`YYYYMMDDHHmmss`). An existing file is never overwritten: when the name is already taken (for example by another process within the same second), the next free name of `<type>-<time>_2.log`, `<type>-<time>_3.log`, … up to `_1000` is used. If all of them exist, the log write counts as failed. A process that writes a second log of the same type to the same folder within the same second continues with the number after the last one it used, so a smaller number is not used again within that second even if its file has been deleted.

### Log content
The success log holds the result of the batch as a JSON array. The error log holds the text of the error as a JSON string; for an `Error` this is its message, without the stack. An error that carries a system error code is written as `operation failed (code <code>)`, without the path.

### Log failures
Writing a log file never changes the result of the batch: the programs have already run, so the Promise still resolves or rejects with the same value, and a failed write never leaves it pending. A failed write is reported with `console.error('failed to output <success|error>: <reason>')` (the report itself never throws); a successful write is reported with `console.log('output <success|error> to: <absolute path>')`.

When a call rejects because a later setting item is invalid (for example a bad `logFd`), the error log is still written to the folder of a valid `logFd` given earlier in the same call, unless `logWhenError` is `false`. A `logWhenError` in the invalid item itself counts too.

## Breaking changes
### Later than 1.0.100
- A relative `logFd` is resolved against the working directory at the time `WBatch` is called. Before, it was resolved when the log was written, after all programs had run, so `process.chdir` in between sent the log elsewhere.
- All programs run in the working directory at the time `WBatch` is called. Before, each ran in the directory that was current when it started.

### Later than 1.0.99
- A `logFd` that cannot hold a log file now rejects before any program runs (see Check of the log folder). Before, only a value that is not a non-empty string, a NUL character and an existing file were rejected. New are: a folder above it is a file; it leads through a link to something that does not exist; a part made only of spaces; and on Windows a part that ends with a dot or a space, a reserved device name without an extension, or one of the characters `<>:"|?*`. Correct the `logFd`.
- The text for a `logFd` that is an existing file is now `invalid settings.logFd: must be under a folder`. Before, it was `invalid settings.logFd: must be a folder path, not an existing file`.
- `settings` must be a plain object. An instance of a class now rejects with `invalid inp[<index>].settings: must be an object` (before: accepted), and a plain object with a `Symbol.toStringTag` is accepted (before: rejected).

### Later than 1.0.98
- The standard input of a program is now closed right after the program starts. Before, it stayed open, so a program that reads standard input until it ends never finished.
- An item that has both `settings` and `prog`, or whose `settings` is not an object, now rejects with `invalid inp[<index>]…` (see Input shape) before any program runs. Before, the program of such an item was skipped without a message, and a `settings` that is not an object had no effect. Put settings and programs in separate items.
- The output of a program that is not valid UTF-8 is now read in the system code page. Before, it was always read as UTF-8 and such text was lost. Output in UTF-8 is unchanged. Give `codeCmd: 'utf8'` to get the former result.
- `args: ''` now passes one empty argument. Before, it passed no argument. Leave out `args`, or give `[]`, to pass none.
- The text of a program that was not found (code `ENOENT`) or cannot be run directly (codes `EACCES`, `EFTYPE` and `EINVAL`) has one more line at the end, which tells which of the two it is. The lines before it, and the text for other codes, are unchanged. Code that compares the whole text has to compare the start, for example `spawn[ENOENT]:`.
- A settings file that exists but cannot be read rejects with an `Error` whose message is `failed to read the settings file (code <code>)`. Before, it was the error of Node.js, whose message contains the path. `code` of the error is unchanged.
- The error log of a call that rejects with an `Error` now holds its text (see Log content). Before, it held `{}`.
- An invalid setting item that also gives `logWhenError: false` no longer leads to an error log. Before, its `logWhenError` was not read when its `logFd` was invalid.
- A second log of the same type to the same folder within the same second, from the same process, continues with the number after the last one it used. Before, it took the first free name. The names differ only when a log written in that second has been deleted.
- Items given inline are read when `WBatch` is called. Before, a program item was read when its turn came, so changes made after the call had an effect. Change the items before the call.
- On systems other than Windows, a `logFd` that is an existing file followed by `/` or `/.` now rejects before any program runs. Before, the programs ran and only the log write failed.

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
