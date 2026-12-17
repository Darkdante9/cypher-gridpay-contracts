import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");

test("package.json declares sideEffects: false and valid exports", () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"),
  );
  assert.equal(pkg.name, "@cypher-gridpay/ui");
  assert.equal(pkg.sideEffects, false);
  assert.equal(pkg.main, "./dist/index.js");
  assert.equal(pkg.types, "./dist/index.d.ts");
  assert.ok(pkg.peerDependencies.react);
  assert.ok(pkg.peerDependencies["react-dom"]);
  assert.ok(pkg.dependencies["@cypher-gridpay/contracts-sdk"]);
});

test("dist/index.js and dist/index.d.ts emit all 8 core components", () => {
  const distIndex = fs.readFileSync(
    path.join(pkgRoot, "dist", "index.js"),
    "utf8",
  );
  const distDts = fs.readFileSync(
    path.join(pkgRoot, "dist", "index.d.ts"),
    "utf8",
  );

  const expectedSymbols = [
    "LedgerCountdown",
    "MoneyDisplay",
    "StellarAddress",
    "FocusTrapDialog",
    "ArchivedEntryBanner",
    "EmptyState",
    "ErrorRecoveryCard",
    "PaymentTableSkeleton",
  ];

  for (const sym of expectedSymbols) {
    assert.ok(distIndex.includes(sym), `dist/index.js missing ${sym}`);
    assert.ok(distDts.includes(sym), `dist/index.d.ts missing ${sym}`);
  }
});
