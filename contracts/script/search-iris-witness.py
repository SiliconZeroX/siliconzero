"""Benchmark or search the public SiliconZero IRIS witness predicate offline.

Requires PyCryptodome. The inputs and outputs are public puzzle data.
"""

import argparse
import json
from multiprocessing import Pool
from struct import pack_into
from time import perf_counter

from Crypto.Hash import keccak


def word(value):
    return value.to_bytes(32, "big")


def address(value):
    if not value.startswith("0x") or len(value) != 42:
        raise argparse.ArgumentTypeError("expected a 20-byte address")
    return int(value, 16)


def seed(value):
    if not value.startswith("0x") or len(value) != 66:
        raise argparse.ArgumentTypeError("expected a 32-byte seed")
    return int(value, 16)


def search_range(task):
    data, first, end, work_bits = task
    preimage = bytearray(data)
    prefix_bytes = (work_bits + 7) // 8
    limit = 1 << (prefix_bytes * 8 - work_bits)
    for candidate in range(first, end):
        pack_into(">Q", preimage, 184, candidate)
        digest = keccak.new(data=preimage, digest_bits=256).digest()
        if int.from_bytes(digest[:prefix_bytes], "big") < limit:
            return candidate - first + 1, candidate, digest.hex()
    return end - first, None, None


def benchmark(samples):
    preimage = bytearray(192)
    check = 0
    start = perf_counter()
    for candidate in range(samples):
        pack_into(">Q", preimage, 184, candidate)
        check ^= keccak.new(data=preimage, digest_bits=256).digest()[0]
    elapsed = perf_counter() - start
    print(json.dumps({"samples": samples, "seconds": elapsed, "hashesPerSecond": samples / elapsed, "check": check}))


def run_search(args):
    data = b"".join(word(value) for value in (args.chain, args.arena, args.chip, args.seed, args.hunter, 0))
    batch_size = 200_000
    tasks = (
        (data, start, min(start + batch_size, args.limit), args.work_bits)
        for start in range(0, args.limit, batch_size)
    )
    start_time = perf_counter()
    completed = 0
    with Pool(args.workers) as workers:
        for count, answer, digest in workers.imap_unordered(search_range, tasks):
            completed += count
            if answer is None:
                continue
            print(json.dumps({
                "witness": "0x" + word(answer).hex(),
                "hash": "0x" + digest,
                "candidate": answer,
                "workBits": args.work_bits,
                "completedHashes": completed,
                "seconds": perf_counter() - start_time,
            }))
            return
    raise SystemExit(f"No witness found after {completed} hashes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    bench = commands.add_parser("bench")
    bench.add_argument("--samples", type=int, default=400_000)
    search = commands.add_parser("search")
    search.add_argument("--chain", type=int, required=True)
    search.add_argument("--arena", type=address, required=True)
    search.add_argument("--chip", type=int, required=True)
    search.add_argument("--seed", type=seed, required=True)
    search.add_argument("--hunter", type=address, required=True)
    search.add_argument("--work-bits", type=int, choices=range(1, 33), required=True)
    search.add_argument("--workers", type=int, default=1)
    search.add_argument("--limit", type=int, default=800_000_000)
    args = parser.parse_args()
    if args.mode == "bench":
        if args.samples <= 0:
            parser.error("samples must be positive")
        benchmark(args.samples)
    else:
        if args.workers <= 0 or not 0 < args.limit <= 1 << 64:
            parser.error("invalid worker count or search bound")
        run_search(args)


if __name__ == "__main__":
    main()
