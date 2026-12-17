// Stand-in for dembrandt's CLI in tests: checks the CDP endpoint it was given, records which environment variables
// reached it, writes the files dembrandt would write, and prints the recorded DTCG JSON of brand.html.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const endpoint = process.env.BROWSER_CDP_ENDPOINT || "";
const version = await fetch(`${endpoint}/json/version`).then((r) => r.json()).catch(() => null);
writeFileSync("env-seen.json", JSON.stringify({ keys: Object.keys(process.env), args: process.argv.slice(2), cdp: !!version?.Browser }));
mkdirSync(join("output", "fixture"), { recursive: true });
writeFileSync(join("output", "fixture", "theme.css"), "@theme { --color-accent: #ff7a1a; }\n");
writeFileSync(join("output", "fixture", "DESIGN.md"), "# fixture\n");
process.stdout.write(readFileSync(join(here, "dembrandt-brand.json"), "utf8"));
