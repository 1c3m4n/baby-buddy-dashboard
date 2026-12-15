import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getCommonFeeding } from "../src/utils/feedingInsights.js";

const solids = { type: "solid food", method: "parent fed" };
const formula = { type: "formula", method: "bottle", amount: "165.00" };
const earlierFormula = { ...formula, amount: 200 };
const breastMilk = { type: "breast milk", method: "left breast" };

assert.equal(getCommonFeeding([solids, formula, earlierFormula]), formula,
  "the most frequent type uses its own latest method and amount");
assert.equal(getCommonFeeding([formula, breastMilk, { ...breastMilk }]), breastMilk,
  "a different type wins when it is more common than formula");
assert.equal(getCommonFeeding([solids, formula]), formula,
  "formula wins ties even when a different type is more recent");
assert.equal(getCommonFeeding([breastMilk, solids]), breastMilk,
  "ties without formula prefer the latest type");
assert.equal(getCommonFeeding([{ type: "invalid" }, null]), undefined);
assert.equal(getCommonFeeding([]), undefined);

const appSource = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const formSource = await readFile(new URL("../src/components/forms/FeedingForm.jsx", import.meta.url), "utf8");
assert.match(appSource, /defaultFeeding=\{modal\.timerId\s*\?\s*getCommonFeeding\(data\.weeklyFeedings\)\s*\?\?\s*getCommonFeeding\(data\.recentFeedings\)\s*:\s*null\}/);
assert.match(formSource, /const initial = entry \?\? \(fromTimer \? defaultFeeding : null\)/);
assert.match(formSource, /initial\?\.type\s*\|\|\s*\(fromTimer \? "formula" : "breast milk"\)/);
assert.match(formSource, /fromTimer && units\.volume === "mL"/);
assert.match(formSource, /type="button"\s+aria-pressed=\{Number\(amount\) === value\}/);

console.log("feeding timer default checks passed");
