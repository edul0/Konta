import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";

await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await cp(".openai/hosting.json", "dist/.openai/hosting.json");

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};
const staticFiles = {};

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "server" || entry.name === ".openai") continue;
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) await collect(filePath);
    else {
      const route = `/${relative("dist", filePath).split(sep).join("/")}`;
      staticFiles[route] = {
        body: (await readFile(filePath)).toString("base64"),
        type: contentTypes[extname(filePath)] || "application/octet-stream"
      };
    }
  }
}

await collect("dist");
const template = await readFile("server/index.js", "utf8");
await writeFile(
  "dist/server/index.js",
  template.replace('"__STATIC_FILES__"', JSON.stringify(staticFiles))
);
