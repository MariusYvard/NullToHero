// Only the Windows test runner supplies a loopback Playwright endpoint.
// A client gets isolated contexts and owns no other client's pages.
export function launchChromium(chromium) {
  const endpoint = process.env.NTH_TEST_CHROMIUM_WS;
  if (process.platform === "win32" && endpoint) {
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+$/.test(endpoint)) throw new Error("Invalid local test endpoint");
    return chromium.connect(endpoint);
  }
  return chromium.launch(process.env.NTH_CHROMIUM ? { executablePath: process.env.NTH_CHROMIUM } : {});
}
