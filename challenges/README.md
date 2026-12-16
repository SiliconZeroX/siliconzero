# Challenge 001 · Mul4×6

**Pass all 1,024 input pairs using fewer than 194 NAND gates and a maximum logic depth of 27.** The two reference files and the Trim and Balanced examples are excluded from rankings. AES S-Box is a separate practice track. The public challenge offers a reproducible benchmark only. It has no funded prize or token payout.

**挑战要求为全部 1,024 组输入正确、NAND 门数少于 194、深度不超过 27。** 两份参考网表及精简、均衡示例均不参与排名。AES S-Box 是独立练习赛道。本挑战用于公开复现实验结果，未设奖金或代币奖励。

## Local run · 本地试算

Use Node 24 from the repository root. Choose a new output filename each time.
在仓库根目录用 Node 24 运行。每次请使用新的输出文件名。

```sh
npm ci --prefix examples --ignore-scripts
node examples/eda-lab.mjs score --track PoD-Mul4x6 --netlist examples/fixtures/mul4x6.tapnet
node examples/eda-lab.mjs synthesize --out balanced.tapnet
node examples/eda-lab.mjs optimize --track PoD-AES-SBox --netlist examples/fixtures/aes-sbox.tapnet --out optimized.tapnet
```

The balanced example scores 194 gates and depth 27. Improve it by at least one gate without increasing depth. The protocol area score equals four times the gate count. The additional fanout and wire length estimates use a virtual grid and have no effect on settlement. Adding `--verify-rpc https://rpc.xlayer.tech` to `score` sends the **complete design** to that RPC for a read-only call.

均衡版为 194 门、深度 27。想达标，至少再节省一门，并保持深度不增加。协议面积分为门数的四倍。扇出与虚拟网格线长只作研究参考，不参与结算。仅在愿意公开电路时给 `score` 加上 `--verify-rpc https://rpc.xlayer.tech`，只读调用会把**完整网表**发送给 RPC。

## Public submission · 公开投稿

1. Use the lab to export the entry JSON or run the command below with your own qualifying file. A pull request publishes your design. Reveal any pending bounty solution first. Use only designs you can publish and a public alias.
2. Keep the generated filename under `challenges/submissions/`. Submit the JSON as a pull request. Never include credentials, a secret salt, binaries or custom evaluation scripts.
3. A maintainer regenerates the reviewed snapshot before merging. The UI ranks entries by gates, depth and then file hash in ascending order. Each release contains a static list. A local score never adds a public entry.

1. 在实验室导出投稿 JSON，或将下方命令中的文件换成自己的达标网表。发起拉取请求会公开设计。请先完成相关悬赏揭示，确认有权公开作品，署名使用公开昵称。
2. 文件名保持不变，放入 `challenges/submissions/` 后提交拉取请求。仅提交 JSON，不附凭据、秘密盐值、二进制程序或自定义评分脚本。
3. 维护者合并前重新生成榜单并复核。榜单按门数、深度、文件哈希依次升序排列，随版本发布。本机试验不会自动上榜。

```sh
node examples/eda-lab.mjs entry --netlist candidate.tapnet --name RevisionA --author MyAlias
```

## Maintainer check · 维护者复核

Use trusted validator code. Review the submitted JSON as data. Each filename must equal the lowercase Keccak-256 hash of the exact netlist without `0x`, followed by `.json`. The validator rejects duplicates, malformed records, symbolic links, oversized inputs and failed truth tables. Review the diff and include the regenerated snapshot in the merge. The main branch check fails on a stale snapshot.

使用可信版本的校验程序，仅将投稿作为数据处理。文件名为原始网表的 Keccak-256 小写哈希，去掉 `0x` 后加 `.json`。重复、字段非法、符号链接、超限及真值表不符的投稿均会被拒绝。复核差异后连同生成的快照一起合并，主分支检查会拒绝过期快照。

```sh
node challenges/build.mjs --write
node challenges/build.mjs
npm --prefix examples test
git diff -- frontend/src/data/challenge.json
```
