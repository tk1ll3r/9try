import { expect, test } from "vitest";
import { defaultData, enumerateStateSpace, evaluateReference, verifyInvariants } from "./reference.mjs";

test("formal model reference enumerates complete finite state space and satisfies all 4 security invariants", () => {
  const cases = enumerateStateSpace(defaultData);
  expect(cases.length).toBe(6 * 6 * 4 * 6 * 4); // 3,456 exhaustive states
  const violations = verifyInvariants(cases, input => evaluateReference(input, defaultData));
  expect(violations).toEqual([]);
});
