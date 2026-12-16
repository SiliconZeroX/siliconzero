/**
 * Experimental v2 layout proxies on a verified tapnet/1 record stream.
 * Count each NAND input pin as one load, including tied inputs. Put the
 * signals in file order on a 16-column unit grid (not a physical layout).
 */
export function routingMetrics(netlist: string) {
  if (netlist.length > 2 + (16 + 768 * 7) * 2 ||
      !/^0x5441504e45540100000000(08|0a)000000\1(?:00[0-9a-f]{12})+$/i.test(netlist)) {
    throw new Error("Invalid tapnet/1 layout");
  }
  const pins = parseInt(netlist.slice(18, 26), 16);
  const loads = Array<number>(pins + 2).fill(0);
  let maxFanout = 0, wireSpan = 0;
  for (let at = 34; at < netlist.length; at += 14) {
    for (const start of [at + 2, at + 8]) {
      const source = parseInt(netlist.slice(start, start + 6), 16);
      if (source >= loads.length) throw new Error("Invalid signal reference");
      maxFanout = Math.max(maxFanout, ++loads[source]);
      // Manhattan distance between the source and the destination on the grid.
      wireSpan += Math.abs((loads.length % 16) - (source % 16))
        + Math.floor(loads.length / 16) - Math.floor(source / 16);
    }
    loads.push(0);
  }
  return { maxFanout, wireSpan };
}

/**
 * Local rewrite for an already validated design. Compare complete truth tables,
 * never a random sample. Merge equal internal signals, then emit only reachable
 * gates. Re-emit each output in pin order, as required by tapnet/1. Callers
 * independently validate the result before exposing or saving it.
 */
export function simplifyNetlist(hex: string): `0x${string}` {
  routingMetrics(hex);
  const pins = parseInt(hex.slice(18, 26), 16);
  const first = pins + 2;
  const count = (hex.length - 34) / 14;
  if (count < pins || count > (pins === 8 ? 768 : 384)) throw Error("Invalid track width");
  const mask = (1n << BigInt(1 << pins)) - 1n;
  const values = [0n, mask];
  for (let bit = 0; bit < pins; bit++) {
    let plane = 0n;
    for (let i = 0; i < 1 << pins; i++) if (i & (1 << bit)) plane |= 1n << BigInt(i);
    values.push(plane);
  }
  const signals = new Map(values.map((v, i) => [v, i]));
  const alias = values.map((_, i) => i);
  const gates: [number, number][] = [];
  const depths = values.map(() => 0);
  for (let at = 34; at < hex.length; at += 14) {
    const a = alias[parseInt(hex.slice(at + 2, at + 8), 16)];
    const b = alias[parseInt(hex.slice(at + 8, at + 14), 16)];
    const value = mask ^ (values[a] & values[b]);
    const depth = 1 + Math.max(depths[a], depths[b]);
    const prior = signals.get(value);
    const id = values.length;
    // A previously chosen wire always precedes this one. Never relink its fan-in.
    const canonical = prior !== undefined && depths[prior] <= depth ? prior : id;
    signals.set(value, canonical);
    gates.push([a, b]);
    depths.push(depth);
    values.push(value);
    alias.push(canonical);
  }
  const outputs = alias.slice(-pins);
  if (outputs.some(id => id < first)) throw Error("Unexpected constant or input output");
  const emitted = new Map<number, number>();
  const records: string[] = [];
  const pin = (i: number) => i.toString(16).padStart(6, "0");
  function emit(id: number, output = false): number {
    if (id < first) return id;
    const found = emitted.get(id);
    if (!output && found !== undefined) return found;
    const [a, b] = gates[id - first];
    const left = emit(a), right = emit(b);
    const next = first + records.length;
    records.push("00" + pin(left) + pin(right));
    emitted.set(id, next);
    return next;
  }
  // Reserve the final consecutive gate positions for the outputs.
  for (const id of outputs) for (const wire of gates[id - first]) emit(wire);
  for (const id of outputs) emit(id, true);
  const before = Math.max(...depths.slice(-pins));
  const after = Math.max(...outputs.map(id => depths[id]));
  if (records.length > count || (records.length === count && after >= before)) return hex as `0x${string}`;
  return (hex.slice(0, 34) + records.join("")) as `0x${string}`;
}
