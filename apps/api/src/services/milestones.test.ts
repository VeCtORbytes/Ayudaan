import "../test-helpers/test-env.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpError } from "../http-error.js";
import { milestoneRaised, parseMilestones } from "./milestones.js";

const rejects400 = (raw: unknown, message: RegExp) =>
  assert.throws(() => parseMilestones(raw), (err: unknown) => err instanceof HttpError && err.status === 400 && message.test(err.message));

describe("parseMilestones", () => {
  it("cleans up the steps and totals them", () => {
    assert.deepEqual(parseMilestones([{ title: " Roof ", amount: 30000 }, { title: "Desks", amount: "19999.5" }]), {
      milestones: [
        { title: "Roof", amount: "30000.00" },
        { title: "Desks", amount: "19999.50" },
      ],
      total: "49999.50",
    });
  });

  it("requires at least 2 steps above the threshold, but not at it", () => {
    assert.equal(parseMilestones([{ title: "All", amount: 50000 }]).total, "50000.00");
    rejects400([{ title: "All", amount: 50000.01 }], /at least 2 steps/);
  });

  it("rejects missing titles and bad amounts", () => {
    rejects400([], /at least one step/);
    rejects400([{ title: "", amount: 10 }], /Step 1 needs a title/);
    rejects400([{ title: "a", amount: 10 }, { title: "b", amount: 0 }], /Step 2 needs a positive amount/);
    rejects400([{ title: "a", amount: 1.005 }], /at most 2 decimals/);
    rejects400([{ title: "a", amount: "abc" }], /positive amount/);
  });
});

describe("milestoneRaised", () => {
  const steps = [{ amount: "30000.00" }, { amount: "30000.00" }, { amount: "30000.00" }];

  it("fills steps in order", () => {
    assert.deepEqual(milestoneRaised("0", steps), ["0.00", "0.00", "0.00"]);
    assert.deepEqual(milestoneRaised("45000.00", steps), ["30000.00", "15000.00", "0.00"]);
    assert.deepEqual(milestoneRaised("90000.00", steps), ["30000.00", "30000.00", "30000.00"]);
  });

  it("caps each step at its amount when overfunded", () => {
    assert.deepEqual(milestoneRaised("120000.00", steps), ["30000.00", "30000.00", "30000.00"]);
  });
});
