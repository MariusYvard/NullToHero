import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const tool = resolve("null-to-hero/tools/inspect/scroll-checkpoints.mjs");
const fixture = resolve("tests/fixtures/scroll-checkpoints.html");

test("scroll checkpoints capture movement, a held frame and a reduced-motion summary", { timeout: 100_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "nth-scroll-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const portableDir = join(root, "runtime");
  await mkdir(join(portableDir, "inspect"), { recursive: true });
  const portableTool = join(portableDir, "inspect", "scroll-checkpoints.mjs");
  await copyFile(tool, portableTool);
  await copyFile(resolve("null-to-hero/tools/launch-chromium.mjs"), join(portableDir, "launch-chromium.mjs"));

  const url = pathToFileURL(fixture);
  url.searchParams.set("freeze-after-half", "");
  const { stdout } = await execute(process.execPath, [
    portableTool, url.href, "--out", root, "--stops", "0,25,50,100", "--settle", "100", "--stage", "#story",
  ], { timeout: 80_000 });
  const reportPath = stdout.trim();
  const report = JSON.parse(await readFile(reportPath, "utf8"));

  assert.equal(report.runtime, "desktop-chromium");
  assert.deepEqual(report.profiles.map(({ viewport, motion }) => [viewport.width, motion]), [
    [1280, "no-preference"], [1280, "reduce"], [390, "no-preference"], [390, "reduce"],
  ]);
  for (const profile of report.profiles) {
    assert.deepEqual(profile.errors, []);
    assert.deepEqual(profile.checkpoints.map(point => point.percent), [0, 25, 50, 100]);
    assert.ok(profile.checkpoints.every(point => point.horizontalOverflow === 0));
    assert.ok(profile.checkpoints.every(point => Math.abs(point.requestedY - point.actualY) <= 1));
    const reduced = profile.motion === "reduce";
    const expectedStates = reduced ? Array(4).fill("static-summary") : ["0", "25", "50", "50"];
    assert.deepEqual(profile.checkpoints.map(point => point.stage.state), expectedStates);
    assert.deepEqual(profile.checkpoints.map(point => point.sameImageAsPrevious), [false, reduced, reduced, true]);
    for (const point of profile.checkpoints) {
      const png = await readFile(join(dirname(reportPath), point.screenshot));
      assert.equal(png.subarray(1, 4).toString(), "PNG");
    }
  }
});

test("checkpoint percentages must include both ends and increase", async () => {
  await assert.rejects(execute(process.execPath, [tool, fixture, "--stops", "0,50,50,100"]),
    error => error.code === 1 && /increasing whole percentages/.test(error.stderr));
});
