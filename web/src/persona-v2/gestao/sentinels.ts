import { GESTAO_SENTINEL_KEYS } from "./contracts";

const SENTINEL_SET = new Set<string>(GESTAO_SENTINEL_KEYS);

export function sentinelKeysInSearch(search: string): string[] {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return [...params.keys()].filter((key) => SENTINEL_SET.has(key));
}

export function sentinelKeysInHash(hash: string): string[] {
  const queryIndex = hash.indexOf("?");
  if (queryIndex < 0) {
    return [];
  }
  return sentinelKeysInSearch(hash.slice(queryIndex));
}

export function sentinelKeysInStorage(storage: Pick<Storage, "length" | "key">): string[] {
  const found: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key && SENTINEL_SET.has(key)) {
      found.push(key);
    }
  }
  return found;
}

export function publicReviewPathWithoutCode(hash: string): string {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  const [path] = trimmed.split("?");
  return `#${path ?? "/revisao-acesso"}`;
}

export function stripSentinelsFromLocation(
  href: string,
  hash: string,
): { hrefHasSentinel: boolean; hashKeys: string[] } {
  const url = new URL(href, "http://console.local");
  return {
    hrefHasSentinel: sentinelKeysInSearch(url.search).length > 0,
    hashKeys: sentinelKeysInHash(hash),
  };
}
