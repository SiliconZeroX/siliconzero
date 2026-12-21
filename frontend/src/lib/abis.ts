import { parseAbi, parseAbiItem } from "viem";

export const tapeCodeTest1Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
]);

export const test1RegistryAbi = parseAbi([
  "function activeHolder(uint256 tokenId) view returns (address)",
  "function arena() view returns (address)",
  "function collection() view returns (address)",
  "function deploymentBlock() view returns (uint256)",
  "function dividendPool() view returns (address)",
  "function externalDividendPool() view returns (address)",
  "function genesisHashrate(uint256 tokenId) view returns (uint256)",
  "function miningPool() view returns (address)",
  "function mpwInfo(uint256 tokenId) view returns (address holder, uint8 slots, uint16 yieldBps, uint16 feeBps, bool open)",
  "function registeredCount() view returns (uint256)",
  "function registrations(uint256 tokenId) view returns (address holder, uint64 lastFreeIrisAt, uint32 version, uint16 scoreBps, uint16 feeBps, uint8 tier, bool marketOpen)",
  "function softStake(uint256 tokenId)",
  "function unregister(uint256 tokenId)",
  "function syncBoard(uint256 tokenId) returns (bool deactivated)",
  "function isKnown(uint256 tokenId) view returns (bool)",
  "function registrationVersion(uint256 tokenId) view returns (uint32)",
  "function setMpwConfig(uint256 tokenId, bool open, uint16 feeBps)",
  "function tierOf(uint256 tokenId) view returns (uint8)",
  "function totalRegisteredWeight() view returns (uint256)",
]);

export const test1TransferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)");
export const test1RegisteredEvent = parseAbiItem("event Registered(uint256 indexed tokenId, address indexed holder, uint8 tier, uint16 scoreBps)");
export const test1UnregisteredEvent = parseAbiItem("event Unregistered(uint256 indexed tokenId, uint32 version)");
export const test1MarketConfiguredEvent = parseAbiItem("event MarketConfigured(uint256 indexed tokenId, bool open, uint16 feeBps)");

export const genesisClockAbi = parseAbi([
  "function genesisStartTime() view returns (uint256)",
  "function genesisLocked() view returns (bool)",
  "function isGenesisLive() view returns (bool)",
  "function miners() view returns (address)",
]);

export const miningConnectionsAbi = parseAbi([
  "function genesis() view returns (address)",
  "function registry() view returns (address)",
  "function source() view returns (address)",
]);

export const fabOccupancyAbi = parseAbi([
  "function boards() view returns (address)",
  "function mining() view returns (address)",
  "function mpwInfo(uint256 tokenId) view returns (address holder, uint8 slots, uint16 yieldBps, uint16 feeBps, bool open)",
  "function usedSlots(uint256 tokenId) view returns (uint256)",
]);
