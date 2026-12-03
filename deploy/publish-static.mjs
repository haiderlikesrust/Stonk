/**
 * Runs before the server starts (deploy/start.sh). Copies this build's static files (scripts, styles
 * and fonts, all named by content hash) into .next/static. With a Dokploy volume mounted there,
 * earlier builds' files stay too, so a page opened just before an update can still load its scripts
 * from the new server. Files no build has shipped for 30 days are removed.
 */
import { copyFile, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

const FROM = "static-build";
const TO = ".next/static";
const MAX_AGE_MS = 30 * 86_400_000;

async function filesIn(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

const now = new Date();
let added = 0;
let removed = 0;

for (const source of await filesIn(FROM)) {
  const target = join(TO, relative(FROM, source));
  // Already there from an earlier build: mark it as still in use.
  const present = await utimes(target, now, now).then(() => true, () => false);
  if (present) continue;
  // Copy, then rename, so a server reading the folder never sees half a file.
  await mkdir(dirname(target), { recursive: true });
  const partial = `${target}.${process.pid}.tmp`;
  await copyFile(source, partial);
  await rename(partial, target);
  added += 1;
}

for (const file of await filesIn(TO)) {
  const modified = await stat(file).then((info) => info.mtimeMs, () => now.getTime());
  if (now.getTime() - modified > MAX_AGE_MS) {
    await rm(file, { force: true });
    removed += 1;
  }
}

console.log(`[static] ${added} files added, ${removed} older than 30 days removed`);
