// Synthesize the multiplication columns. Final output gates are emitted last,
// so two redundant inversions per output are unnecessary. When balancing,
// consume the shallowest signals first, with a stable deterministic tie break.
export function synthesizeMul(balance = true) {
  const gates = [];
  const depths = Array(12).fill(0); // constants 0, 1 and ten input signals
  const outputs = [];
  const columns = Array.from({ length: 11 }, () => []);
  function nand(a, b) {
    gates.push([a, b]);
    depths.push(1 + Math.max(depths[a], depths[b]));
    return depths.length - 1;
  }
  const invert = x => nand(x, x);
  const xor = (a, b, notBoth) => nand(nand(a, notBoth), nand(b, notBoth));

  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 6; b++) {
      columns[a + b].push(invert(nand(2 + a, 6 + b)));
    }
  }
  for (let k = 0; k < 10; k++) {
    const queue = columns[k];
    while (queue.length > 1) {
      if (balance) queue.sort((x, y) => depths[y] - depths[x]);
      const a = queue.pop(), b = queue.pop();
      const notBoth = nand(a, b), sum = xor(a, b, notBoth);
      if (!queue.length) {
        queue.push(sum);
        columns[k + 1].push(invert(notBoth));
      } else {
        const c = queue.pop(), notCarry = nand(sum, c);
        queue.push(xor(sum, c, notCarry));
        columns[k + 1].push(nand(notBoth, notCarry));
      }
    }
    outputs.push(queue[0]);
  }

  // tapnet/1 stores the ten output signals in the final ten gate records.
  const order = gates.map((_, i) => i + 12).filter(i => !outputs.includes(i)).concat(outputs);
  const ids = Array.from({ length: 12 }, (_, i) => i);
  order.forEach((old, i) => { ids[old] = i + 12; });
  const data = new Uint8Array(16 + 7 * order.length);
  data.set([84, 65, 80, 78, 69, 84, 1, 0, 0, 0, 0, 10, 0, 0, 0, 10]);
  for (const [i, old] of order.entries()) {
    const [a, b] = gates[old - 12].map(n => ids[n]);
    if (a >= 12 + i || b >= 12 + i) throw new Error("Invalid output ordering");
    data.set([0, 0, a >> 8, a & 255, 0, b >> 8, b & 255], 16 + 7 * i);
  }
  return data;
}
