import assert from "node:assert/strict";
import test from "node:test";
import { overlapsGrade, parseGrade } from "./grade.ts";

test("Schwierigkeit bleibt als Text erhalten und bekommt min/max", () => {
  assert.deepEqual(parseGrade("III-IV"), { grade: "III-IV", min: 3, max: 4 });
  assert.deepEqual(parseGrade("IV-"), { grade: "IV-", min: 4, max: 4 });
  assert.deepEqual(parseGrade("III+"), { grade: "III+", min: 3, max: 3 });
  assert.deepEqual(parseGrade("4-5"), { grade: "4-5", min: 4, max: 5 });
  assert.deepEqual(parseGrade("VI"), { grade: "VI", min: 6, max: 6 });
  assert.deepEqual(parseGrade(""), { grade: "", min: null, max: null });
});

test("Filter überlappt die Spanne der Strecke", () => {
  assert.equal(overlapsGrade(3, 4, 4, 5), true);
  assert.equal(overlapsGrade(2, 2, 3, 4), false);
  assert.equal(overlapsGrade(null, null, 3, 3), false);
  assert.equal(overlapsGrade(5, 6, null, null), true);
});
