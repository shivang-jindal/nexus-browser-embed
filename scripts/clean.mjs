import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const targets = [
  "dist",
  "release",
  "packages/shared/dist",
  "packages/main/dist",
  "packages/preload/dist",
  "packages/renderer/dist",
];

for (const t of targets) {
  await rm(path.join(root, t), { recursive: true, force: true });
  console.log(`removed ${t}`);
}