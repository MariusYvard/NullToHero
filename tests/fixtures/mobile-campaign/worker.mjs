// An adapter for the repository's synthetic UI only. It never uses a network target supplied by a job.
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { launchChromium } from "../../../null-to-hero/tools/launch-chromium.mjs";
import { chromium, webkit } from "playwright";

const work = JSON.parse(fs.readFileSync(0, "utf8"));
const profiles = new Map([
  ["desktop-chromium-mobile-emulation", { engine: chromium, width: 320, height: 568, colorScheme: "light" }],
  ["desktop-webkit-mobile-emulation", { engine: webkit, width: 390, height: 844, colorScheme: "dark" }],
]);
const profile = profiles.get(work.runtime);
if (!profile || work.device !== `${profile.width}x${profile.height}` || work.osVersion !== `${os.platform()} ${os.release()}`) {
  console.log(JSON.stringify({ ...work, result: "blocked", steps: [], observed: "Fixture runtime does not match the plan", artifacts: [] }));
} else {
  const { engine, width, height, colorScheme } = profile;
  const browser = engine === chromium ? await launchChromium(engine) : await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme });
    await page.goto(new URL("../mobile-validation/index.html", import.meta.url).href);
    const email = page.getByRole("textbox", { name: "Email" });
    const sample = "qa@example.invalid";
    await email.fill(sample);
    const actualTheme = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const value = await email.inputValue();
    await page.screenshot({ path: "form.png" });
    const passed = value === sample && actualTheme === colorScheme && work.settings.includes(`${actualTheme} theme`);
    console.log(JSON.stringify({
      ...work,
      result: passed ? "pass" : "fail",
      steps: ["Open the local fixture", "Enter a synthetic email address", "Read back the field and the color scheme"],
      observed: `Field value: ${value}; browser preference: ${actualTheme}`,
      artifacts: ["form.png"],
    }));
  } finally { await browser.close(); }
}
