import { describe, expect, it } from "vitest";
import { GESTAO_SENTINEL_KEYS } from "./contracts";
import {
  publicReviewPathWithoutCode,
  sentinelKeysInHash,
  sentinelKeysInSearch,
  sentinelKeysInStorage,
  stripSentinelsFromLocation,
} from "./sentinels";

describe("sentinelas fora de URL e armazenamento", () => {
  it("remove código de e-mail da revisão pública", () => {
    expect(publicReviewPathWithoutCode("#/revisao-acesso?codigo=abc")).toBe("#/revisao-acesso");
    expect(sentinelKeysInHash("#/revisao-acesso?codigo=abc")).toEqual(["codigo"]);
    expect(sentinelKeysInSearch("?handle=x&q=vendas")).toEqual(["handle"]);
  });

  it("não aceita sentinelas em href ou storage", () => {
    const storage = {
      length: 2,
      key(index: number) {
        return index === 0 ? "theme" : "attemptId";
      },
    };
    expect(sentinelKeysInStorage(storage)).toEqual(["attemptId"]);
    expect(
      stripSentinelsFromLocation("http://console.local/app?password=secret", "#/inbox"),
    ).toEqual({ hrefHasSentinel: true, hashKeys: [] });
    expect(GESTAO_SENTINEL_KEYS).toContain("csrfToken");
  });
});
