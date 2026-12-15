#!/usr/bin/env node
import { readGuide, search } from "./web/guidance.mjs";

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "search" && args.length) {
    console.log(JSON.stringify(search(args.join(" ")), null, 2));
  } else if (command === "read" && (args.length === 1 || (args.length === 3 && args[1] === "--from" && args[2]))) {
    process.stdout.write(await readGuide(args[0], args[2]));
  } else {
    throw new Error('Usage: web-guide.mjs search "image priority" | read <id> [--from <local-checkout>]');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
