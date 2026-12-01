import assert from "node:assert/strict";
import test from "node:test";
import { lage } from "./level.ts";

const cal = {
  calLw: 40,
  calMw: 80,
  calHw: 140,
  calMwMin: null,
  calMwMax: null,
  calUnit: "cm" as const,
};

test("Ampel nur bei passender Einheit", () => {
  assert.equal(lage(30, "cm", cal), "niedrig");
  assert.equal(lage(90, "cm", cal), "passend");
  assert.equal(lage(140, "cm", cal), "hoch");
  assert.equal(lage(90, "m3s", cal), null);
  assert.equal(lage(90, "cm", { ...cal, calLw: null, calHw: null }), null);
});
