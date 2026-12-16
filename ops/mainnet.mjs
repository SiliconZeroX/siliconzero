#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { bem, collection, connect, contractAddress, deployer, eligibility, json, lower, quicknet, registry, router, viem } from './chain.mjs';

const { encodeDeployData, encodeFunctionData, getContractAddress, keccak256, parseAbi, zeroAddress } = viem;
const names = ['UniswapV2PolExecutor', 'GenesisEmissionVault', 'ActiveHashratePool', 'TCT1DividendPool',
  'POLBuybackVault', 'SiliconMaterials1155', 'LithoFabEngine', 'IRISHuntArena', 'PoADParetoAndIP', 'EDABountyMarket'];
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const artifact = name => read(new URL('../contracts/out/xlayer196/' + name + '.sol/' + name + '.json', import.meta.url));
const createAddress = (from, nonce) => lower(getContractAddress({ from, nonce }));
const tracks = [
  ['MUL', 'PoD-Mul4x6', '0xc176dc2cf303aeb7f44e1dd694d48e6af35355df','TapMul4x6Verifier'],
  ['AES_SBOX', 'PoD-AES-SBox', '0xebd5c1464a4ab6f48c44925112450c01a3fc4249','TapAesSboxVerifier'],
];

export async function verifyTracks(c, blockNumber) {
  const settings = {};
  const abi = parseAbi(['function verifiers(bytes32) view returns (address)']);
  for (const [prefix, track, address, name] of tracks) {
    const current = await c.readContract({address:router, blockNumber, abi, functionName:'verifiers',
      args:[keccak256(viem.stringToHex(track))]});
    assert.equal(lower(current),address);
    const hash = keccak256(await c.getCode({address,blockNumber}));
    assert.equal(hash,keccak256(artifact(name).deployedBytecode.object),name+' runtime mismatch');
    settings[prefix+'_VERIFIER_ADDRESS']=address;
    settings[prefix+'_VERIFIER_CODE_HASH']=hash;
  }
  return settings;
}

// Rebuild the complete sequence independently of Forge's descriptive fields.
export function expected(firstNonce, build = artifact) {
  const at = names.map((_, n) => createAddress(deployer, firstNonce + BigInt(n)));
  const [executor, genesis, mining, dividends, vault, materials, fab, iris, pareto, bounty] = at;
  const sil = createAddress(genesis, 1n);
  const args = [
    ['0x182a927119d56008d921126764bf884221b10f59', '0xdf38f24fe153761634be942f9d859f3dba857e95',
      '0xe538905cf8410324e03a5a23c1c177a474d59b2b', bem, deployer],
    [deployer], [genesis, registry, deployer], [sil, registry], [sil, bem, executor, registry, deployer],
    [genesis, bem, eligibility, vault, mining, 20000000000000000n, 23300000n, deployer],
    [sil, materials, registry, mining, dividends, bem, vault, quicknet,
      [40000000000000000n, 80000000000000000n], [46600000n, 93200000n], deployer],
    [fab], [fab, router, zeroAddress, deployer], [router, vault],
  ];
  const steps = names.map((name, i) => {
    const { abi, bytecode } = build(name);
    return { name, created: at[i], to: null, input: encodeDeployData({ abi, bytecode: bytecode.object, args: args[i] }) };
  });
  const calls = [
    [genesis, 'setLaunchRegistry', [registry]], [genesis, 'setGenesisScheduleRelay', [materials]],
    [genesis, 'setPools', [mining, pareto]], [mining, 'setSource', [fab]],
    [materials, 'wire', [fab, iris]], [fab, 'wire', [iris, pareto]],
    [quicknet, 'bindFab', [fab]], [quicknet, 'bindArena', [iris]], [executor, 'bindVault', [vault]],
  ];
  for (const [to, name, values] of calls) {
    const abi = parseAbi(['function ' + name + '(' + values.map(() => 'address').join(',') + ')']);
    steps.push({ name, to, input: encodeFunctionData({ abi, functionName: name, args: values }) });
  }
  steps.forEach((s, n) => { s.nonce = firstNonce + BigInt(n); });
  return { steps, addresses: { executor, genesis, mining, dividends, vault, materials, fab, iris, pareto, bounty, sil } };
}

function sameTx(tx, step) {
  assert.equal(lower(tx.from), deployer);
  assert.equal(Number(tx.chainId), 196);
  assert.equal(BigInt(tx.value), 0n);
  assert.equal(BigInt(tx.nonce), step.nonce);
  assert.equal(tx.to ? lower(tx.to) : null, step.to);
  if (keccak256(tx.input) !== keccak256(step.input)) throw Error('Payload differs for ' + step.name);
}

export function audit(run, build = artifact) {
  assert.equal(Number(run.chain), 196);
  assert.equal(run.transactions.length, 19);
  assert.deepEqual(run.receipts, []);
  assert.deepEqual(run.pending, []);
  const review = expected(BigInt(run.transactions[0].transaction.nonce), build);
  let gas = 0n;
  for (const [i, t] of run.transactions.entries()) {
    const step = review.steps[i];
    assert.ok(!t.hash, 'Use a dry-run manifest');
    assert.equal(t.transactionType, step.created ? 'CREATE' : 'CALL');
    assert.equal(lower(t.contractAddress), step.created ?? step.to);
    if (step.created) assert.equal(t.contractName, step.name);
    sameTx(t.transaction, step);
    gas += BigInt(t.transaction.gas);
    assert.equal(t.additionalContracts.length, i === 1 ? 1 : 0);
    if (i === 1) {
      const child = t.additionalContracts[0];
      assert.equal(child.contractName, 'SILToken');
      assert.equal(lower(child.address), review.addresses.sil);
      assert.equal(keccak256(child.initCode), keccak256(build('SILToken').bytecode.object));
    }
  }
  return { ...review, gas };
}

// Allow no gaps or nonce ambiguity. Pending/replaced transactions require manual investigation.
export async function resume(c, { steps }, hashes) {
  assert.ok(Array.isArray(hashes) && hashes.length <= steps.length);
  for (const [i, hash] of hashes.entries()) {
    assert.match(hash, /^0x[0-9a-fA-F]{64}$/);
    const [tx, receipt] = await Promise.all([c.getTransaction({ hash }), c.getTransactionReceipt({ hash })]);
    sameTx(tx, steps[i]);
    assert.equal(receipt.status, 'success');
    assert.equal(receipt.blockHash, tx.blockHash);
    assert.equal(receipt.blockHash, (await c.getBlock({ blockNumber: receipt.blockNumber })).hash);
    assert.equal(receipt.contractAddress?.toLowerCase() ?? null, steps[i].created ?? null);
    if (steps[i].created) assert.ok((await c.getCode({ address: steps[i].created }))?.length > 2);
  }
  if (hashes.length < steps.length) {
    for (const blockTag of ['latest', 'pending']) {
      const nonce = await c.getTransactionCount({ address: deployer, blockTag });
      assert.equal(BigInt(nonce), steps[hashes.length].nonce, 'Unaccounted nonce or pending transaction');
    }
  }
  return hashes.length;
}

export async function verifyStage(c, addresses, done, bound, block) {
  const { genesis, mining, dividends, vault, fab, iris, materials, executor, pareto, sil, bounty } = addresses;
  const { number: blockNumber } = block;
  const links = [
    [registry, 'administrator', deployer], [registry, 'collection', collection],
    [registry, 'arena', bound ? iris : zeroAddress], [registry, 'miningPool', bound ? mining : zeroAddress],
    [registry, 'dividendPool', bound ? dividends : zeroAddress], [registry, 'externalDividendPool', bound ? vault : zeroAddress],
    [quicknet, 'fab', done >= 17 ? fab : zeroAddress], [quicknet, 'arena', done >= 18 ? iris : zeroAddress],
  ];
  if (done >= 2) links.push([genesis, 'sil', sil], [sil, 'genesis', genesis]);
  if (done >= 11) links.push([genesis, 'launchRegistry', registry]);
  if (done >= 12) links.push([genesis, 'genesisScheduleRelay', materials]);
  if (done >= 13) links.push([genesis, 'miners', mining], [genesis, 'pareto', pareto]);
  if (done >= 14) links.push([mining, 'source', fab]);
  if (done >= 15) links.push([materials, 'engine', fab], [materials, 'arena', iris]);
  if (done >= 16) links.push([fab, 'arena', iris], [fab, 'pareto', pareto], [fab, 'entropy', quicknet],
    [iris, 'fab', fab], [iris, 'boards', registry], [iris, 'dividends', dividends], [iris, 'mining', mining],
    [vault, 'executor', executor], [materials, 'externalVault', vault], [bounty, 'polVault', vault],
    [bounty, 'trackVerifier', router], [pareto, 'verifier', router], [pareto, 'fab', fab], [materials, 'staking', eligibility]);
  if (done >= 19) links.push([executor, 'vault', vault]);
  if (done >= 5) for (const pool of [mining, dividends, vault]) {
    links.push([pool, 'registry', registry], [pool, 'genesis', genesis], [pool, 'sil', sil]);
  }
  if (done >= 2) {
    const abi = parseAbi(['function genesisStartTime() view returns (uint256)', 'function genesisLocked() view returns (bool)',
      'function announcedGenesisTime() view returns (uint256)', 'function releasedEpochs() view returns (uint256)']);
    for (const functionName of ['genesisStartTime','genesisLocked','announcedGenesisTime','releasedEpochs']) {
      assert.ok(!await c.readContract({ address: genesis, abi, blockNumber, functionName }), 'Unexpected ' + functionName);
    }
  }
  for (let i = 0; i < links.length; i += 4) {
    await Promise.all(links.slice(i, i+4).map(async ([addr, method, wanted]) =>
      assert.equal(await contractAddress(c, blockNumber, addr, method), wanted, 'Unexpected ' + addr + '.' + method)));
  }
  assert.equal((await c.getBlock({ blockNumber })).hash, block.hash, 'Reorg during review');
}

export async function snapshot(c, block) {
  const blockNumber = block.number;
  const abi = parseAbi(['function registeredCount() view returns (uint256)', 'function activeHolder(uint256) view returns (address)']);
  const count = Number(await c.readContract({ address: registry, abi, functionName: 'registeredCount', blockNumber }));
  const bitmap = Buffer.alloc(1250);
  let active = 0;
  for (let i = 0; i < 10000; i += 400) {
    const contracts = Array.from({ length: 400 }, (_, j) =>
      ({ address: registry, abi, functionName:'activeHolder', args:[BigInt(i + j + 1)] }));
    const result = await c.multicall({ contracts, blockNumber, batchSize: 0, allowFailure:false,
      multicallAddress:'0xca11bde05977b3631167028862be2a173976ca11' });
    assert.equal(result.length, 400);
    result.forEach((holder, j) => {
      if (lower(holder) !== zeroAddress) {
        ++active;
        bitmap[(i+j) >> 3] |= 1 << ((i+j) % 8);
      }
    });
  }
  assert.ok(active <= count);
  assert.equal((await c.getBlock({ blockNumber })).hash, block.hash);
  const clean = count === active && active >= 1000;
  return { blockNumber, count, active, stale: count-active, clean, GENESIS_ACTIVE_BITMAP: clean ? '0x'+bitmap.toString('hex') : undefined };
}

if (import.meta.main) {
  const { values:v } = parseArgs({ options: {
    candidate:{type:'string'}, receipts:{type:'string'}, rpc:{type:'string'}, bound:{type:'boolean'}, snapshot:{type:'boolean'},
  } });
  if (v.snapshot) {
    assert.ok(!v.candidate && !v.receipts && !v.bound);
    const c = await connect(v.rpc);
    const result = await snapshot(c, await c.getBlock());
    console.log(json(result));
    if (!result.clean) process.exitCode = 2;
  } else {
    assert.ok(v.candidate, 'Supply --candidate <Forge dry-run JSON> or --snapshot');
    const review = audit(read(v.candidate));
    const { addresses:a, steps, gas } = review;
    if (v.bound) assert.ok(v.receipts, '--bound requires the reviewed 19 receipts');
    let done, trackSettings;
    if (v.receipts) {
      const c = await connect(v.rpc);
      done = await resume(c, review, read(v.receipts));
      if (v.bound) assert.equal(done, 19);
      const head = await c.getBlock();
      trackSettings = await verifyTracks(c, head.number);
      await verifyStage(c, a, done, !!v.bound, head);
    }
    const manifest = steps.map(({ name, nonce, to, input })=>({ name, nonce, to, payloadHash:keccak256(input) }));
    console.log(json({ chain:196, addresses:a, gas, manifest, verifiedReceiptCount:done,
      nextToReview:done === undefined ? undefined : manifest[done] ?? null, registryCalls:0, genesisActivationCalls:0 }));
    if (v.bound) {
      const settings = { REGISTRY:registry, TCT1:collection, GENESIS_VAULT:a.genesis, MINING_POOL:a.mining,
        TCT1_DIVIDEND_POOL:a.dividends, POL_VAULT:a.vault, FAB_ENGINE:a.fab, IRIS_ARENA:a.iris,
        MATERIALS:a.materials, PARETO:a.pareto, SIL:a.sil, BEM:bem, EDA_BOUNTY:a.bounty };
      for (const [name, address] of Object.entries(settings)) console.log('NEXT_PUBLIC_' + name + '_ADDRESS=' + address);
      for (const [name, value] of Object.entries(trackSettings)) console.log('NEXT_PUBLIC_' + name + '=' + value);
      console.log('NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK=77843145\nNEXT_PUBLIC_GENESIS_TIMESTAMP=0');
    }
  }
}
