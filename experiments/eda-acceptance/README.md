# SiliconZero · EDA acceptance / 电路交付验收

Run a small design review offline with Node.js 20+ and no dependencies. A sponsor specifies a game-logic function and two engineering limits. A person or AI agent submits a NAND circuit. Re-run the same command to compare a revised design against the original brief.

用 Node.js 20+ 在本地验收小型游戏逻辑电路，无需安装依赖。需求方给出真值表和门数、深度上限，开发者或 AI 提交 NAND 网表。示例是双开关控制器，恰好按下一个开关时输出 1。

```sh
cd experiments/eda-acceptance
node check.mjs --brief fixtures/xor-brief.json --candidate fixtures/xor-netlist.json
node --test check.test.mjs
```

Append `--out review.json` to save a new report. Existing files are never overwritten. The example passes all four rows with four gates at depth three. Change `maxGates` to 3 in a copy of the brief to see a correct circuit fail the cost limit.

加 `--out review.json` 可另存报告，已有文件会拒绝覆盖。示例共 4 个门，深度 3，4 组输入全部达标。把需求副本的 `maxGates` 改成 3 即可看到功能正确但成本超限的拒收报告。

## Format / 文件规则

| JSON fields | Meaning / 含义 |
| --- | --- |
| `title`, `sponsor`, `acceptanceContact`, `quotedBudget` | Required text labels, 1–120 characters. Use public aliases. A quote is nonbinding. The contact is hashed with the brief and omitted from the displayed report. / 必填文字，建议使用公开别名。预算仅为意向。验收联系人参与摘要计算，报告中不直接展示。 |
| `inputs`, `truthTable` | 2–6 distinct input labels. One output bit for every binary input from all zeros to all ones. The first input is the most significant bit. / 2–6 个不同输入名，按二进制升序列出所有输出位。左侧输入为最高位。 |
| `maxGates`, `maxDepth` | Inclusive integer limits from 0 through 256. A direct input has depth 0. Each NAND adds 1 to the larger input depth. / 两项上限均为 0 至 256 的整数，含端点。原始输入深度为 0，NAND 深度等于两路输入最大深度加 1。 |
| `author`, `gates`, `output` | Candidate alias, up to 256 pairs of earlier wire IDs, one output wire ID. Input wires start at 0. With two inputs, the first NAND writes wire 2. Repeated pins implement NOT. / 提交者别名、最多 256 对前序线号、一个输出线号。输入从 0 起编号，双输入时首个门输出到 2 号线。两脚接同一根线即可取反。 |

Both JSON files must use the fixture fields and UTF-8, at most 64 KiB each. Use unique keys. / 两份文件均采用示例字段和 UTF-8，每份至多 64 KiB，字段请勿重名。

## Review / 如何复核

- Exit `0` passes. Exit `1` rejects a well-formed submission. The JSON report includes each counterexample, the measured limits and suspect wire IDs. Exit `2` indicates invalid input or a file error on stderr. / 退出码 0 为达标，1 为拒收，报告列出所有反例、实测指标与可疑线号。2 为文件或输入错误，见标准错误流。
- Padding checks reject unused gates, repeated wire functions and intermediate gates replaceable by a constant or either direct input without affecting any output. This is a strict scoring rule. It cannot prove global minimality. / 拒绝悬空门、功能重复线及可被常量或自身某一路输入替代的中间门。规则用于排除常见填充手段，无法证明全局最优。
- `sha256` uses UTF-8 JSON with sorted top-level keys and compact formatting. Array order matters. The pair hashes the version, brief digest and candidate digest joined by LF, with lowercase hex and no trailing LF. Recompute locally to check the exact submission. / 顶层键排序后以紧凑 JSON 计算摘要，保持数组顺序。配对摘要依次拼接版本、需求摘要和候选摘要，以换行分隔，末尾无换行。复核时请重新运行。
- Local evaluation covers one Boolean output. Physical timing, routing, commercial acceptance, authorship and payment are outside its scope. No wallets, RPC calls, signatures, settlement or Season 0 dependencies. / 仅验证单输出布尔功能，无法证明物理时序、布线、商业验收、作者身份或付款状态。工具独立于赛季页面，不连钱包、不访问链、不签名、不结算。
