import assert from "node:assert/strict";
import test from "node:test";
import { isExplicitJudgeDemo, mpwRentHref, readMpwBoardId, resolveMainnetSection, resolveWorkbenchRoute } from "../src/lib/workbenchRoute.ts";

test("configured root opens Pre-Launch while unconfigured root opens the demo", () => {
  assert.equal(resolveWorkbenchRoute("", "", true), "xlayer");
  assert.equal(resolveWorkbenchRoute("", "#litho", true), "xlayer");
  assert.equal(resolveWorkbenchRoute("", "", false), "overview");
  assert.equal(resolveWorkbenchRoute("?demo=0", "#xlayer", false), "xlayer");
  assert.equal(resolveMainnetSection(""), "overview");
  assert.equal(resolveMainnetSection("#xlayer"), "overview");
});

test("mainnet module navigation never selects the simulation", () => {
  for (const route of ["overview", "litho", "iris", "pqc", "mpw", "eda", "ip", "season"]) {
    const hash = `#${route}`;
    assert.equal(resolveWorkbenchRoute("", hash, true), "xlayer");
    assert.equal(resolveMainnetSection(hash), route);
  }
  assert.equal(resolveWorkbenchRoute("?demo=1", "#ip", true), "overview");
  assert.equal(resolveMainnetSection("#season?tab=orders"), "season");
  assert.equal(resolveWorkbenchRoute("?demo=1", "#season?tab=market", true), "overview");
});

test("explicit judge mode keeps every sandbox route independent of the live deployment", () => {
  for (const configured of [false, true]) {
    assert.equal(resolveWorkbenchRoute("?demo=1", "", configured), "overview");
    assert.equal(resolveWorkbenchRoute("?demo=1", "#xlayer", configured), "overview");
    for (const route of ["overview", "litho", "iris", "pqc", "mpw", "eda"]) {
      assert.equal(resolveWorkbenchRoute("?demo=1", `#${route}`, configured), route);
    }
  }
});

test("only an explicit Judge Demo query opts into simulated milestone progress", () => {
  assert.equal(isExplicitJudgeDemo("?demo=1"), true);
  assert.equal(isExplicitJudgeDemo(""), false);
  assert.equal(isExplicitJudgeDemo("?demo=0"), false);
});

test("MPW listing links preserve the current mode and select a valid Test1 on Litho", () => {
  const selection = mpwRentHref("1024");
  assert.equal(selection, "#litho?mpw=1024");
  assert.equal(resolveWorkbenchRoute("?demo=1", selection, true), "litho");
  assert.equal(resolveWorkbenchRoute("", selection, true), "xlayer");
  assert.equal(resolveMainnetSection(selection), "litho");
  assert.equal(resolveMainnetSection("#mpw"), "mpw");
  assert.equal(readMpwBoardId(selection), "1024");
  assert.equal(readMpwBoardId("#litho?mpw=0421"), "421");
  assert.equal(readMpwBoardId("#mpw?mpw=421"), undefined);
  assert.equal(readMpwBoardId("#litho?mpw=-1"), undefined);
  assert.equal(readMpwBoardId(mpwRentHref(String(1n << 256n))), undefined);
});
