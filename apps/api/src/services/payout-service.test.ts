import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allocateDonation } from "./payout-service.js";

describe("allocateDonation", () => {
  const steps = [
    { id: 1, amountPaise: 3000 },
    { id: 2, amountPaise: 3000 },
    { id: 3, amountPaise: 3000 },
  ];

  it("fills the first unfilled step, spilling into the next", () => {
    assert.deepEqual(allocateDonation(0, 1000, steps), [{ milestoneId: 1, paise: 1000 }]);
    assert.deepEqual(allocateDonation(2000, 2000, steps), [
      { milestoneId: 1, paise: 1000 },
      { milestoneId: 2, paise: 1000 },
    ]);
    assert.deepEqual(allocateDonation(0, 9000, steps), [
      { milestoneId: 1, paise: 3000 },
      { milestoneId: 2, paise: 3000 },
      { milestoneId: 3, paise: 3000 },
    ]);
  });

  it("puts overfunding on the last step, so no money goes unassigned", () => {
    assert.deepEqual(allocateDonation(8000, 3000, steps), [{ milestoneId: 3, paise: 3000 }]);
    assert.deepEqual(allocateDonation(9000, 500, steps), [{ milestoneId: 3, paise: 500 }]);
  });

  it("assigns nothing when a post has no steps", () => {
    assert.deepEqual(allocateDonation(0, 1000, []), []);
  });
});
