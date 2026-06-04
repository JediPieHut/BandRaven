import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");

function extractMethodBody(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} exists`);

  const bodyStart = source.indexOf("{", start);
  assert.notEqual(bodyStart, -1, `${marker} has a body`);

  let depth = 0;
  for (let i = bodyStart; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    if (depth === 0) return source.slice(bodyStart, i + 1);
  }

  throw new Error(`${marker} body was not closed`);
}

test("player dock show clears expanded-card hidden state", () => {
  const showBody = extractMethodBody(appSource, "show: function ()");
  const clearHidden = showBody.indexOf('classList.remove("sheet-hidden")');
  const showDock = showBody.indexOf('classList.add("show")');

  assert.notEqual(clearHidden, -1, "show() removes sheet-hidden");
  assert.notEqual(showDock, -1, "show() marks the dock visible");
  assert.ok(clearHidden < showDock, "sheet-hidden is cleared before showing the dock");
});
