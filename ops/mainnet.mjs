#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

export async function verifyTracks(c, blockNumber, build = artifact) {
  const settings = {};
  const runtime = await c.getCode({address:router, blockNumber});
  assert.equal(keccak256(runtime),keccak256(build('TrackParetoVerifier').deployedBytecode.object),'Track router runtime mismatch');
  assert.equal(await contractAddress(c, blockNumber, router, 'owner'),deployer,'Track router owner mismatch');
  const abi = parseAbi(['function verifiers(bytes32) view returns (address)']);
  for (const [prefix, track, address, name] of tracks) {
    const current = await c.readContract({address:router, blockNumber, abi, functionName:'verifiers',
      args:[keccak256(viem.stringToHex(track))]});
    assert.equal(lower(current),address);
    const hash = keccak256(await c.getCode({address,blockNumber}));
    assert.equal(hash,keccak256(build(name).deployedBytecode.object),name+' runtime mismatch');
    settings[prefix+'_VERIFIER_ADDRESS']=address;
    settings[prefix+'_VERIFIER_CODE_HASH']=hash;
  }
  return settings;
}

// An empty receipt list is already a production preflight, not an offline rehearsal.
export function governanceAddress(configured, production = false) {
  if (configured === undefined && !production) return deployer;
  assert.ok(configured && viem.isAddress(configured), 'Set EXTENSION_GOVERNANCE to a valid address');
  const address = lower(configured);
  assert.notEqual(address, zeroAddress, 'Zero EXTENSION_GOVERNANCE');
  if (production) assert.notEqual(address, deployer, 'EXTENSION_GOVERNANCE cannot be the deployer');
  return address;
}

export async function verifyGovernance(c, address, blockNumber) {
  address = governanceAddress(address, true);
  assert.ok((await c.getCode({address, blockNumber}))?.length > 2, 'Missing governance code');
  const abi = parseAbi(['function getThreshold() view returns (uint256)', 'function getOwners() view returns (address[])']);
  const [threshold, owners] = await Promise.all(['getThreshold', 'getOwners'].map(functionName =>
    c.readContract({address, abi, blockNumber, functionName})));
  const members = new Set(owners.map(lower));
  assert.ok(threshold >= 2n && threshold <= BigInt(owners.length), 'Invalid governance threshold');
  assert.ok(members.size === owners.length && !members.has(zeroAddress) && !members.has(address),
    'Invalid governance owners');
  return { threshold, ownerCount: owners.length };
}

// Rebuild the complete sequence independently of Forge's descriptive fields.
export function expected(firstNonce, build = artifact, configured = process.env.EXTENSION_GOVERNANCE) {
  const extensionGovernance = governanceAddress(configured);
  const at = names.map((_, n) => createAddress(deployer, firstNonce + BigInt(n)));
  const [executor, genesis, mining, dividends, vault, materials, fab, iris, pareto, bounty] = at;
  const sil = createAddress(genesis, 1n), rules = createAddress(genesis, 2n);
  const policy = createAddress(materials, 1n), generations = createAddress(materials, 2n);
  const modules = createAddress(materials, 3n);
  const chipNFT = createAddress(fab, 1n), exchange = createAddress(fab, 2n);
  const artwork = createAddress(chipNFT, 1n);
  const args = [
    ['0x182a927119d56008d921126764bf884221b10f59', '0xdf38f24fe153761634be942f9d859f3dba857e95',
      '0xe538905cf8410324e03a5a23c1c177a474d59b2b', bem, deployer],
    [deployer], [genesis, registry, deployer], [sil, registry], [sil, bem, executor, registry, deployer],
    [genesis, bem, eligibility, vault, mining, 20000000000000000n, 23300000n, deployer, extensionGovernance],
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
  return { steps, addresses: { executor, genesis, mining, dividends, vault, materials, fab, iris, pareto, bounty,
    sil, rules, policy, generations, modules, chipNFT, artwork, exchange, extensionGovernance } };
}

function sameTx(tx, step) {
  assert.equal(lower(tx.from), deployer);
  assert.equal(Number(tx.chainId), 196);
  assert.equal(BigInt(tx.value), 0n);
  assert.equal(BigInt(tx.nonce), step.nonce);
  assert.equal(tx.to ? lower(tx.to) : null, step.to);
  if (keccak256(tx.input) !== keccak256(step.input)) throw Error('Payload differs for ' + step.name);
}

// Check actual constructor arguments and internal CREATEs too. A factory can
// exceed the initcode limit even while its runtime stays below the code limit.
function checkSize(name, input, runtime) {
  const initBytes = viem.size(input), runtimeBytes = viem.size(runtime);
  assert.ok(initBytes > 0 && initBytes <= 49152, name+' exceeds initcode budget');
  assert.ok(runtimeBytes > 0 && runtimeBytes <= 24576, name+' exceeds runtime code budget');
  return { initBytes, runtimeBytes };
}

export function audit(run, build = artifact, configured = process.env.EXTENSION_GOVERNANCE) {
  assert.equal(Number(run.chain), 196);
  assert.equal(run.transactions.length, 19);
  assert.deepEqual(run.receipts, []);
  assert.deepEqual(run.pending, []);
  const review = expected(BigInt(run.transactions[0].transaction.nonce), build, configured);
  const { sil, rules, policy, generations, modules, extensionGovernance, genesis, fab } = review.addresses;
  const { chipNFT, artwork, exchange } = review.addresses;
  const internalCreates = {
    1: [['SILToken', sil], ['Test1BoardRulesV2', rules]],
    5: [['EconomicPolicy', policy, [extensionGovernance]], ['ProcessGenerations', generations, [extensionGovernance, genesis]]],
    6: [['SiliconChip', chipNFT], ['ChipArtwork', artwork], ['ChipExchange', exchange, [chipNFT, sil]]],
    14: [['GameplayModuleRegistry', modules, [extensionGovernance, fab]]],
  };
  let gas = 0n;
  const sizes = {};
  for (const [i, t] of run.transactions.entries()) {
    const step = review.steps[i];
    assert.ok(!t.hash, 'Use a dry-run manifest');
    assert.equal(t.transactionType, step.created ? 'CREATE' : 'CALL');
    assert.equal(lower(t.contractAddress), step.created ?? step.to);
    if (step.created) assert.equal(t.contractName, step.name);
    sameTx(t.transaction, step);
    if (step.created) sizes[step.name] = checkSize(step.name, step.input, build(step.name).deployedBytecode.object);
    gas += BigInt(t.transaction.gas);
    const children = internalCreates[i] ?? [];
    assert.equal(t.additionalContracts.length, children.length);
    children.forEach(([name, address, args], j) => {
      const child = t.additionalContracts[j];
      assert.equal(child.transactionType, 'CREATE');
      assert.equal(child.contractName, name);
      assert.equal(lower(child.address), address);
      const { abi, bytecode } = build(name);
      const init = args ? encodeDeployData({ abi, bytecode:bytecode.object, args }) : bytecode.object;
      assert.equal(keccak256(child.initCode), keccak256(init), name+' initCode mismatch');
      sizes[name] = checkSize(name, init, build(name).deployedBytecode.object);
    });
  }
  return { ...review, gas, sizes };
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

// Solidity embeds these constructor addresses in runtime code at every use site.
// Keep the ABI getter checks below, and verify all repeated occurrences and all other bytes.
async function verifyChipRuntime(c, blockNumber, build, name, address, expectedAddresses) {
  const { object, immutableReferences = {} } = build(name).deployedBytecode;
  const live = await c.getCode({ address, blockNumber });
  assert.ok(live && live.length > 2 && live.length === object.length, name + ' runtime size mismatch');
  const code = viem.hexToBytes(live), template = viem.hexToBytes(object);
  const inputs = Object.values(immutableReferences).map(refs => {
    const word = code.slice(refs[0].start, refs[0].start + 32);
    for (const { start, length } of refs) {
      assert.equal(length, 32, name + ' immutable width mismatch');
      template.set(word, start);
    }
    return viem.bytesToHex(word);
  });
  assert.deepEqual(inputs.sort(), expectedAddresses.map(a => viem.padHex(a, { size:32 })).sort(),
    name + ' constructor addresses mismatch');
  assert.equal(keccak256(code), keccak256(template), name + ' runtime mismatch');
}

export async function verifyStage(c, addresses, done, bound, block, build = artifact) {
  const { genesis, mining, dividends, vault, fab, iris, materials, executor, pareto, sil, bounty, rules } = addresses;
  const { policy, generations, modules, extensionGovernance } = addresses;
  const { number: blockNumber } = block;
  const links = [
    [registry, 'administrator', deployer], [registry, 'collection', collection],
    [registry, 'arena', bound ? iris : zeroAddress], [registry, 'miningPool', bound ? mining : zeroAddress],
    [registry, 'dividendPool', bound ? dividends : zeroAddress], [registry, 'externalDividendPool', bound ? vault : zeroAddress],
    [quicknet, 'fab', done >= 17 ? fab : zeroAddress], [quicknet, 'arena', done >= 18 ? iris : zeroAddress],
  ];
  if (done >= 2) {
    links.push([genesis, 'sil', sil], [sil, 'genesis', genesis], [genesis, 'boardRules', rules], [rules, 'REGISTRY', registry]);
    const runtime = await c.getCode({address: rules, blockNumber});
    assert.ok(runtime && keccak256(runtime) === keccak256(build('Test1BoardRulesV2').deployedBytecode.object),
      'Test1 V2 runtime mismatch');
    if (bound) assert.ok(await c.readContract({address:rules, blockNumber, functionName:'ready',
      abi:parseAbi(['function ready() view returns (bool)'])}), 'Incomplete Test1 V2 import');
  }
  if (done >= 6) links.push([materials, 'policy', policy], [materials, 'generations', generations],
    [materials, 'modules', done >= 15 ? modules : zeroAddress],
    [policy, 'governance', extensionGovernance], [generations, 'governance', extensionGovernance],
    [generations, 'genesis', genesis]);
  if (done >= 7) {
    const { chipNFT, artwork, exchange } = addresses;
    links.push([fab, 'boardRules', rules], [fab, 'policy', policy], [fab, 'generations', generations],
      [fab, 'chipNFT', chipNFT], [fab, 'exchange', exchange],
      [chipNFT, 'factory', fab], [chipNFT, 'artwork', artwork],
      [exchange, 'chips', chipNFT], [exchange, 'currency', sil]);
    await Promise.all([
      verifyChipRuntime(c, blockNumber, build, 'SiliconChip', chipNFT, [fab, artwork]),
      verifyChipRuntime(c, blockNumber, build, 'ChipArtwork', artwork, []),
      verifyChipRuntime(c, blockNumber, build, 'ChipExchange', exchange, [chipNFT, sil]),
    ]);
  }
  if (done >= 11) links.push([genesis, 'launchRegistry', registry]);
  if (done >= 12) links.push([genesis, 'genesisScheduleRelay', materials]);
  if (done >= 13) links.push([genesis, 'miners', mining], [genesis, 'pareto', pareto]);
  if (done >= 14) links.push([mining, 'source', fab]);
  if (done >= 15) links.push([materials, 'engine', fab], [materials, 'arena', iris],
    [modules, 'governance', extensionGovernance], [modules, 'fab', fab]);
  if (done >= 16) links.push([fab, 'arena', iris], [fab, 'pareto', pareto], [fab, 'entropy', quicknet],
    [iris, 'fab', fab], [iris, 'boards', registry], [iris, 'dividends', dividends], [iris, 'mining', mining],
    [vault, 'executor', executor], [materials, 'externalVault', vault], [bounty, 'polVault', vault],
    [bounty, 'trackVerifier', router], [pareto, 'verifier', router], [pareto, 'fab', fab], [materials, 'staking', eligibility]);
  if (done >= 19) links.push([executor, 'vault', vault]);
  if (done >= 5) for (const pool of [mining, dividends, vault]) {
    links.push([pool, 'registry', registry], [pool, 'genesis', genesis], [pool, 'sil', sil], [pool, 'boardRules', rules]);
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

// A deterministic fingerprint for pre-Genesis revisions. Raw compiler bytecode excludes
// constructor arguments and nonces, so a different deployer nonce is not a rules edit.
export function settlementBuild(build = artifact) {
  const modules = ['Test1BoardRulesV2','GenesisEmissionVault','ActiveHashratePool',
    'TCT1DividendPool','POLBuybackVault','LithoFabEngine','SiliconMaterials1155',
    'EconomicPolicy','ProcessGenerations','GameplayModuleRegistry','SiliconChip','ChipArtwork','ChipExchange'];
  const hashes = Object.fromEntries(modules.map(name => [name, keccak256(build(name).bytecode.object)]));
  const rulesRuntime = keccak256(build('Test1BoardRulesV2').deployedBytecode.object);
  return { hashes, rulesRuntime, digest: keccak256(viem.concatHex([...Object.values(hashes), rulesRuntime])) };
}

export async function snapshot(c, block) {
  const { lookupTest1Profile } = await import('../frontend/src/data/test1Catalog.ts');
  const blockNumber = block.number;
  const abi = parseAbi(['function registeredCount() view returns (uint256)', 'function activeHolder(uint256) view returns (address)']);
  const count = Number(await c.readContract({ address: registry, abi, functionName: 'registeredCount', blockNumber }));
  const bitmap = Buffer.alloc(1250);
  let active = 0, eligible = 0;
  for (let i = 0; i < 10000; i += 400) {
    const contracts = Array.from({ length: 400 }, (_, j) =>
      ({ address: registry, abi, functionName:'activeHolder', args:[BigInt(i + j + 1)] }));
    const result = await c.multicall({ contracts, blockNumber, batchSize: 0, allowFailure:false,
      multicallAddress:'0xca11bde05977b3631167028862be2a173976ca11' });
    assert.equal(result.length, 400);
    result.forEach((holder, j) => {
      if (lower(holder) !== zeroAddress) {
        ++active;
        if (lookupTest1Profile(i + j + 1)) ++eligible;
        bitmap[(i+j) >> 3] |= 1 << ((i+j) % 8);
      }
    });
  }
  assert.ok(active <= count);
  assert.equal((await c.getBlock({ blockNumber })).hash, block.hash);
  const clean = count === active && eligible > 0;
  return { blockNumber, count, active, eligible, stale: count-active, clean, GENESIS_ACTIVE_BITMAP: clean ? '0x'+bitmap.toString('hex') : undefined };
}

if (import.meta.main) {
  const { values:v } = parseArgs({ options: {
    candidate:{type:'string'}, receipts:{type:'string'}, rpc:{type:'string'}, bound:{type:'boolean'}, snapshot:{type:'boolean'},
    pilot:{type:'boolean'}, artifacts:{type:'string'},
  } });
  const build = v.artifacts ? name => read(resolve(v.artifacts, name+'.sol', name+'.json')) : artifact;
  if (v.pilot) {
    assert.ok(v.candidate && !v.receipts && !v.bound && !v.snapshot, '--pilot accepts an unbound dry-run candidate only');
    const { pilotPreflight } = await import('./launch-pilot.mjs');
    const review = audit(read(v.candidate),build);
    const governance = review.addresses.extensionGovernance;
    const client = await connect(v.rpc);
    const head = await client.getBlock();
    await verifyStage(client, review.addresses, 0, false, head, build);
    await verifyTracks(client, head.number, build);
    const multisig = governance === deployer ? null : await verifyGovernance(client, governance, head.number);
    const result = await pilotPreflight(client, head, review, multisig);
    console.log(json(result));
    if (result.step1.blockers.length) process.exitCode = 2;
  } else if (v.snapshot) {
    assert.ok(!v.candidate && !v.receipts && !v.bound);
    const c = await connect(v.rpc);
    const result = await snapshot(c, await c.getBlock());
    console.log(json(result));
    if (!result.clean) process.exitCode = 2;
  } else {
    assert.ok(v.candidate, 'Supply --candidate <Forge dry-run JSON> or --snapshot');
    if (v.bound) assert.ok(v.receipts, '--bound requires the reviewed 19 receipts');
    const governance = governanceAddress(process.env.EXTENSION_GOVERNANCE, !!v.receipts);
    const review = audit(read(v.candidate), build, governance);
    const { addresses:a, steps, gas } = review;
    let done, trackSettings, governanceCheck, pilotHandoff;
    if (v.receipts) {
      const c = await connect(v.rpc);
      done = await resume(c, review, read(v.receipts));
      if (v.bound) assert.equal(done, 19);
      const head = await c.getBlock();
      governanceCheck = await verifyGovernance(c, governance, head.number);
      trackSettings = await verifyTracks(c, head.number, build);
      await verifyStage(c, a, done, !!v.bound, head, build);
      if (v.bound) {
        const { verifyPilotHandoff } = await import('./launch-pilot.mjs');
        pilotHandoff = await verifyPilotHandoff(c, head, a);
      }
    }
    const manifest = steps.map(({ name, nonce, to, input })=>({ name, nonce, to, payloadHash:keccak256(input) }));
    console.log(json({ chain:196, addresses:a, gas, manifest, sizes:review.sizes, settlementBuild:settlementBuild(build), verifiedReceiptCount:done,
      governancePlaceholder:governance === deployer, governanceCheck, pilotHandoff,
      nextToReview:done === undefined ? undefined : manifest[done] ?? null, registryCalls:0, genesisActivationCalls:0 }));
    if (v.bound) {
      const settings = { REGISTRY:registry, TCT1:collection, GENESIS_VAULT:a.genesis, BOARD_RULES:a.rules, MINING_POOL:a.mining,
        TCT1_DIVIDEND_POOL:a.dividends, POL_VAULT:a.vault, FAB_ENGINE:a.fab, IRIS_ARENA:a.iris,
        CHIP_NFT:a.chipNFT, CHIP_ARTWORK:a.artwork, CHIP_EXCHANGE:a.exchange,
        MATERIALS:a.materials, PARETO:a.pareto, SIL:a.sil, BEM:bem, EDA_BOUNTY:a.bounty };
      for (const [name, address] of Object.entries(settings)) console.log('NEXT_PUBLIC_' + name + '_ADDRESS=' + address);
      for (const [name, value] of Object.entries(trackSettings)) console.log('NEXT_PUBLIC_' + name + '=' + value);
      console.log('NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK=77843145\nNEXT_PUBLIC_GENESIS_TIMESTAMP=0');
    }
  }
}
