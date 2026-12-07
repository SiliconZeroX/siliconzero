const BLOCKS_PER_LOG_QUERY = 2_000n;
const LOG_QUERIES_PER_PAGE = 4;
const CANDIDATES_PER_PAGE = 16;
const MAX_RANGE_SPLITS = 3;

export type MpwMarketChange = { tokenId: bigint; open: boolean; blockNumber: bigint; logIndex: number };
export type MpwHistoryCursor = {
  nextBlock: bigint | null;
  seen: readonly bigint[];
  candidates: readonly bigint[];
};

type ReadLogs = (fromBlock: bigint, toBlock: bigint) => Promise<MpwMarketChange[]>;

function logRangeStart(toBlock: bigint, firstBlock: bigint): bigint {
  const windowStart = toBlock - BLOCKS_PER_LOG_QUERY + 1n;
  return windowStart > firstBlock ? windowStart : firstBlock;
}

function isLogRangeError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const { message, cause } = current as { message?: string; cause?: unknown };
    if (message && /range (?:is |was )?(?:too (?:large|wide)|exceed|limit)|(?:too many|maximum number of) (?:logs|results)|query returned more|response size exceeded/i.test(message)) return true;
    current = cause;
  }
  return false;
}

async function readBoundedLogs(readLogs: ReadLogs, fromBlock: bigint, toBlock: bigint, splits = 0): Promise<MpwMarketChange[]> {
  try {
    return await readLogs(fromBlock, toBlock);
  } catch (error) {
    if (splits === MAX_RANGE_SPLITS || fromBlock === toBlock || !isLogRangeError(error)) throw error;
    const middle = (fromBlock + toBlock) / 2n;
    const earlier = await readBoundedLogs(readLogs, fromBlock, middle, splits + 1);
    const later = await readBoundedLogs(readLogs, middle + 1n, toBlock, splits + 1);
    return [...earlier, ...later];
  }
}

export async function readMpwCandidatePage(readLogs: ReadLogs, firstBlock: bigint, cursor: MpwHistoryCursor) {
  let { nextBlock } = cursor;
  if (nextBlock !== null && nextBlock < firstBlock) nextBlock = null;
  const seen = new Set(cursor.seen);
  const candidates = [...cursor.candidates];

  if (candidates.length === 0 && nextBlock !== null) {
    const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
    while (nextBlock !== null && nextBlock >= firstBlock && ranges.length < LOG_QUERIES_PER_PAGE) {
      const fromBlock = logRangeStart(nextBlock, firstBlock);
      ranges.push({ fromBlock, toBlock: nextBlock });
      nextBlock = fromBlock > firstBlock ? fromBlock - 1n : null;
    }
    const pages = await Promise.all(ranges.map(({ fromBlock, toBlock }) => readBoundedLogs(readLogs, fromBlock, toBlock)));
    const changes = pages.flat().sort((a, b) => a.blockNumber === b.blockNumber
      ? b.logIndex - a.logIndex
      : a.blockNumber < b.blockNumber ? 1 : -1);
    for (const { tokenId, open } of changes) {
      if (seen.has(tokenId)) continue;
      seen.add(tokenId);
      if (open) candidates.push(tokenId);
    }
  }

  const tokenIds = candidates.slice(0, CANDIDATES_PER_PAGE);
  const remaining = candidates.slice(CANDIDATES_PER_PAGE);
  const nextCursor: MpwHistoryCursor | null = remaining.length || nextBlock !== null
    ? { nextBlock, seen: [...seen], candidates: remaining }
    : null;
  return { tokenIds, nextCursor };
}
