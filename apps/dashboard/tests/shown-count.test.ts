/** A count as a badge draws it: whole up to 99, "99+" past it. */

import { expect, test } from "bun:test";
import { shownCount } from "@/commons/hooks/use-needs-you";

test("whole up to 99, 99+ past it", () => {
  expect([1, 9, 99, 100, 1234].map(shownCount)).toEqual(["1", "9", "99", "99+", "99+"]);
});
