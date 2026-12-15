import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ILedgerRepository, LedgerEntryInput, LedgerEntryRecord } from "../interfaces/ledger-repository.js";
import { LedgerService } from "./ledger-service.js";

describe("LedgerService", () => {
  it("delegates donation recording and history lookup to the repository", async () => {
    const appended: LedgerEntryInput[] = [];
    const expectedRecords: LedgerEntryRecord[] = [
      {
        id: 1,
        kind: "donation",
        postId: 10,
        donorUserId: 2,
        amount: "500.00",
        providerTransactionId: "tx_1",
        payload: {},
        hash: "abc",
        prevHash: null,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ];

    const fakeRepo: ILedgerRepository = {
      async append(entry) {
        appended.push(entry);
        return { id: 1, hash: "abc" };
      },
      async getChainForPost(postId) {
        assert.equal(postId, 10);
        return expectedRecords;
      },
    };

    const service = new LedgerService(fakeRepo);
    const result = await service.record({
      kind: "donation",
      postId: 10,
      donorUserId: 2,
      amount: "500.00",
      providerTransactionId: "tx_1",
    });

    assert.deepEqual(result, { id: 1, hash: "abc" });
    assert.equal(appended.length, 1);
    assert.deepEqual(await service.getPublicHistory(10), expectedRecords);
  });
});
