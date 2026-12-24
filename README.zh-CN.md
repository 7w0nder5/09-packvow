# PackVow · 发布前看看 npm 会把哪些文件打进包

改过 `.npmignore` 或 `package.json` 的 `files` 后，用 PackVow 检查构建产物有没有漏掉、临时文件有没有混进来。它离线运行 npm 的打包预演，把得到的路径与批准清单逐项比较。检查不会发布包或生成 `.tgz`。

[English](README.md)

## 用仓库自己的清单试一次

需要 Node.js 22.21.0 或更高版本和 npm 10 或 11。下面的命令使用 [packvow.lock.json](packvow.lock.json)。两组路径都为空就表示打包范围与清单一致。文件内容变化不在本次检查范围内。

```sh
node ./bin/packvow.js check . --lock ./packvow.lock.json
```

在源码根目录执行 `npm run demo`，可以复现一次文件范围稳定、内容清单却不符合预期的打包。脚本在临时目录里创建私有示例包，连续两次预演都少了 `dist/index.js`，多了 `dist/debug.txt`。检查返回 `1`。纠正两个文件后再运行相同检查，返回 `0`。演示结束会清理临时文件。CI 会在所有支持的操作系统和 Node.js 版本上运行同一端到端预演，文档中的输出不是人工复制的历史结果：

```text
before repair  [1]  {"missing":["dist/index.js"],"unexpected":["dist/debug.txt"]}
after repair   [0]  {"missing":[],"unexpected":[]}
```

## 两次预演给出不同结果时

用 `--verify-stability` 重复预演。两次文件集合不一致会返回 `2`。先让构建输出稳定，再核对 `missing` 和 `unexpected`，避免把临时文件写进批准清单。

[批准清单](packvow.lock.json) · [npm 预演](src/npm.js) · [清单解析](src/lock.js) · [对照测试](test/core.test.js)

## 命令

仅接受以下四种精确命令形式：

```text
packvow check <package-root> --lock <lock-file>
packvow check <package-root> --lock <lock-file> --verify-stability
packvow --help
packvow --version
```

`<package-root>` 是交给 npm 检查的本地 package；`<lock-file>` 是已批准的路径集合。PackVow 支持 npm 主版本 10 和 11。对于 npm 12，PackVow 会明确拒绝，而不会猜测已经变化的输出合同。

默认检查只运行一次 npm dry-run。如果 CI 期间 package 目录可能变化，可以追加 `--verify-stability`。PackVow 会执行两次相同的 dry-run；两次路径集合不同时返回状态 `2`。这个检查会让 npm pack 工作量接近翻倍，因此保持为显式选项。

`packvow --version` 输出 `packvow 0.1.0`，并在末尾写入一个 LF。帮助与版本命令返回状态 `0`；其他缺失、重排、组合或额外参数返回状态 `2`。

## Lock 合同

lock 必须是无 BOM 的严格 UTF-8 与严格 JSON；重复对象成员会被拒绝。顶层对象精确包含 `schemaVersion` 和 `files` 两个成员。

最小有效 lock 为：

```json
{"schemaVersion":1,"files":[]}
```

合同规则固定：

- `schemaVersion` 的原始 JSON 数字词法必须精确为 `1`；`1.0`、`1e0` 等形式会被拒绝。
- `files` 包含 0 至 100,000 个字符串。
- 每个字符串必须符合下述路径语法。
- 字符串按原始 UTF-8 字节严格升序排列，因此也不能重复。
- 每个字符串都与 npm 的 `files[*].path` 值精确比较。

每个 lock 路径与 npm 路径都必须是非空字符串，并且只包含完整 Unicode 标量值。路径规则如下：

- 不含 NUL；
- 使用 `/` 作为分隔符；
- 不以 `/` 开头；
- 不含反斜杠；
- 不以符合 `^[A-Za-z]:` 的 ASCII 盘符前缀开头；
- 按 `/` 分割后，不含空段、`.` 段或 `..` 段。

glob 字符没有特殊含义，只是普通路径字符。PackVow 不执行大小写折叠、Unicode 归一化、分隔符转换、percent decode、路径段清理或任何其他路径改写。

lock 路径必须已经按原始 UTF-8 字节严格升序排列。PackVow 对 npm 路径应用同一语法验证、拒绝重复路径，再按原始 UTF-8 字节排序后比较。

lock 是批准记录，不是给 npm 的指令。PackVow 不创建或更新 lock。

## 固定 npm 协议

发起 pack 请求前后，PackVow 都会在 POSIX 上运行 `npm --version`，在 Windows 上运行 `npm.cmd --version`，且两次结果必须相同。标准输出必须是无 BOM 的严格 UTF-8，并且精确为一个稳定的 `10.x.y` 或 `11.x.y` 版本号加 LF。每次版本检查都在 10,000 ms 后超时。npm 12、预发布/构建形式、额外输出、检查期间版本变化及其他任何格式都会被拒绝。

pack 请求以 package root 为工作目录，并在 60,000 ms 后超时。在 POSIX 系统上，命令 token 精确为：

```text
npm pack . --dry-run --json --ignore-scripts --offline --workspaces=false --include-workspace-root=false --logs-max=0 --update-notifier=false
```

在 Windows 上，固定的逻辑 npm 命令只有可执行文件 token 不同：

```text
npm.cmd pack . --dry-run --json --ignore-scripts --offline --workspaces=false --include-workspace-root=false --logs-max=0 --update-notifier=false
```

Windows 命令 token 中不包含用户提供的路径。PackVow 尤其不会通过 `--cache` 或 `--pack-destination` 传递路径参数。它会在操作系统临时目录中创建一个名称以 `packvow-` 开头的独占临时根目录，再提供以下环境变量：

- `npm_config_cache=<临时根目录>/cache`
- `npm_config_pack_destination=<临时根目录>/pack`

正常完成或发生可处理失败后，PackVow 会尝试删除临时根目录。工作成功后清理失败时，清理错误会作为操作错误返回。npm 工作与清理同时失败时，npm 错误保留为主要诊断。清理失败或强制终止都可能留下临时目录。

固定参数使 npm 请求保持离线、禁用脚本和 workspace 选择、抑制 npm 日志，并关闭 npm 更新提示。发起 pack 请求前，PackVow 还会检查 package 的 `scripts` 成员：

- `scripts` 存在时必须是非数组对象；
- 只要该对象拥有精确命名为 `prepublishOnly`、`prepack` 或 `prepare` 的 own property，就会拒绝，不检查其值。

`prepack` 和 `prepare` 可以在 npm 打包前运行；`prepublishOnly` 在发布时运行，可能使实际发布与 pack 检查产生差异。因此，除固定传入 `--ignore-scripts` 外，PackVow 还拒绝这三个键。参见 npm 的[生命周期脚本文档](https://docs.npmjs.com/cli/v11/using-npm/scripts/)。

## 接受的 npm 输出

对于 npm 10 和 11，标准输出必须是无 BOM 的严格 UTF-8，并解析为拒绝重复对象成员的严格 JSON。必要结构精确如下：

1. 顶层是长度精确为 1 的数组；
2. 唯一 artifact 是对象，并拥有数组 `files`；
3. 每个 `files` 元素都是对象，并拥有字符串 `path`。

`files` 数组最多包含 100,000 个条目。严格解析后，其他名称不重复的 npm 元数据会被忽略。PackVow 不重新解释其他顶层结构，不推测其他字段名，也不退回文本解析。非法 UTF-8、非法 JSON、重复对象成员、必要结构不符、重复路径或不符合 lock 路径合同的路径都会成为操作错误。

## 结果与退出码

PackVow 比较已验证的 npm 路径集合与 lock 中的精确路径集合。

| 状态 | 含义 |
| ---: | --- |
| `0` | 检查完成且两个路径集合完全相等，或者已显示帮助/版本。 |
| `1` | 检查完成，两个路径集合不同。 |
| `2` | 调用、输入、npm 版本、生命周期策略、临时存储、npm 执行、编码、JSON、输出结构或其他操作检查失败。 |

退出码 `0` 的标准输出精确为以下 JSON 行：

```json
{"missing":[],"unexpected":[]}
```

退出码 `1` 时，`missing` 包含 lock 中存在但 npm 结果中缺少的路径，`unexpected` 包含 npm 结果中存在但 lock 中没有的路径；两个数组都按原始 UTF-8 字节排序。例如：

```json
{"missing":["README.md"],"unexpected":["README.txt"]}
```

每个结果都只含以上两个成员，成员顺序如示例所示，并以单个 LF 结尾。

退出码 `2` 时标准输出为空。标准错误只有一行，以 `packvow: ` 开头，并以单个 LF 结尾。PackVow 不会把 npm 原始输出或文件内容复制到该诊断中。

## 输入与资源边界

- `<package-root>` 的最终条目必须是现有普通目录，不能是符号链接。
- `<lock-file>` 与 `<package-root>/package.json` 的最终条目必须分别是现有普通文件，不能是符号链接。
- lock 与 package manifest 各自最多 16,777,216 字节；两者都必须是无 BOM 的严格 UTF-8 与不含重复成员的严格 JSON。
- 每个 npm 子进程的标准输出与标准错误分别最多 16,777,216 字节。
- lock 的 `files` 数组与 npm 返回的 `files` 数组分别最多 100,000 个条目。
- dry-run 成功后，临时 `pack` 目录必须仍为空。随后，PackVow 会在比较路径前复核 package root 目录、lock 文件与 package manifest 的快照。
- 使用 `--verify-stability` 时，两次 dry-run 必须返回相同的字节序路径集合，之后才会与 lock 比较。

这些检查能发现以上三个快照的变化，但不会把完整 package 目录树变成原子快照。

## 只读边界与副作用

“只读”承诺只适用于 `<package-root>` 下的条目：PackVow 不创建、替换、重命名或删除 package root 条目。npm 仍需读取 package 文件，以确定并组装 dry-run pack 结果；在记录访问时间的文件系统上，读取可能更新 atime。

PackVow 会在操作系统临时目录下写入独占 cache 与 pack destination，并在返回前尝试删除临时根目录。强制终止、操作系统失败、清理失败或权限丢失可能留下该临时目录。因此，本工具不声称整个文件系统零写入。

结果与诊断中的路径可能暴露私有仓库结构；应相应保护终端日志和 CI 产物。

完整威胁模型和漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 非目标

PackVow 不会：

- 创建、更新或修复 lock；
- 发布、安装或下载 package；
- 创建可分发的 `.tgz` 归档；
- 运行 package 生命周期脚本；
- 支持 npm 主版本 12，或推测未知 npm 输出格式；
- 处理 workspace 集合，或在一次调用中比较多个 package；
- 哈希或比较文件内容、大小、mode、权限、所有权或时间戳；
- 验证 exports、types、运行时行为、许可证合规、秘密信息、恶意代码、来源、签名或 registry 状态；
- 提供原子快照，或为并发变化的 package root 提供沙箱；
- 防御已经被攻破的 Node.js 运行时、npm 可执行文件、操作系统或账户。

干净结果只表示：在该时刻，受支持 npm 的 dry-run 文件集合与给定 lock 相等。

## 与 PathRoster 的明确边界

[PathRoster](https://github.com/7w0nder5/06-pathroster) 遍历现有目录树、读取普通文件内容、计算 SHA-256，并创建或验证外置完整性清单。它独立于 npm 打包规则描述已经落盘的目录树。

PackVow 不盘点整棵目录树，也不哈希内容。它要求受支持的 npm 计算 package 文件集合，然后只把返回路径与一份已存在的精确 lock 比较。两者回答不同问题，不能彼此替代。

## npm 依据与相邻工具

- npm 在 [npm pack 参考](https://docs.npmjs.com/cli/v11/commands/npm-pack/)中说明了 `npm pack`、`--dry-run`、JSON 输出、workspace 控制和 `--ignore-scripts`。
- [`npm-packlist`](https://github.com/npm/npm-packlist) 计算应进入 npm package 的文件；它是库，不执行 PackVow 的精确版本化 lock 合同。
- Fluid Framework 的 [`generate packlist`](https://github.com/microsoft/FluidFramework/blob/main/build-tools/packages/build-cli/src/commands/generate/packlist.ts) 命令根据 npm dry-run JSON 生成路径列表；PackVow 则检查一份既有精确 lock，并用退出状态表示漂移。
- [`publint`](https://github.com/publint/publint) 检查打包兼容性与常见 package 配置问题。PackVow 不执行这些 lint 规则，只检查完整文件集合是否相等。

项目采用 [MIT License](LICENSE)，版本记录见 [CHANGELOG.md](CHANGELOG.md)。


---

[全部项目](https://github.com/7w0nder5)　·　[持续集成](https://github.com/7w0nder5/09-packvow/actions)
