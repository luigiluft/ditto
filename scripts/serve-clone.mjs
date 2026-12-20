// serve-clone — a static server for heavy site mirrors.
//
// WHY THIS EXISTS: `python -m http.server` speaks HTTP/1.0 WITHOUT keep-alive and opens a new connection per file.
// On a clone with hundreds of images and large textures that becomes a queue, and the result is misleading: the
// page assembles halfway and the section that lost the race shows up EMPTY, which looks like a copy defect.
// It cost hours on a Webflow clone: a gallery stayed empty, yet with a 38 s wait it appeared in full. The mirror had
// been 1:1 all along.
//
// Usage: node serve-clone.mjs --dir MIRROR/site [--port 8124]
import { createServer } from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";

const USAGE = "Usage: node serve-clone.mjs --dir MIRROR/site [--port 8124]";
if (process.argv.includes("--help") || process.argv.includes("-h")) { console.log(USAGE); process.exit(0); }

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const root = resolve(arg("dir", "."));
const port = parseInt(arg("port", "8124"), 10);

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".avif": "image/avif",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg",
  ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".ktx2": "image/ktx2", ".hdr": "image/vnd.radiance", ".riv": "application/octet-stream",
  ".bin": "application/octet-stream", ".map": "application/json",
};

const server = createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { urlPath = req.url; }
  if (urlPath.endsWith("/")) urlPath += "index.html";

  // Traversal guard: resolve, and require the target to stay INSIDE the root.
  const target = resolve(join(root, urlPath));
  if (target !== root && !target.startsWith(root + sep)) {
    res.writeHead(403).end("outside the root");
    return;
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("404");
    return;
  }
  const info = statSync(target);
  res.writeHead(200, {
    "content-type": TYPES[extname(target).toLowerCase()] || "application/octet-stream",
    "content-length": info.size,
    // NEVER cache: the mirror is regenerated after every fix, and a cache keeps the owner's browser serving the
    // WRONG file after the fix. It cost a whole round: in a clean profile the gallery looked right and in the
    // cached profile it was black, because Chrome had kept the broken SVG mask for an hour.
    "cache-control": "no-store, no-cache, must-revalidate",
    "pragma": "no-cache",
    "connection": "keep-alive",
  });
  createReadStream(target)
    .on("error", (e) => { console.error(`read failed ${target}: ${e.message}`); res.destroy(); })
    .pipe(res);
});

server.keepAliveTimeout = 30000;
server.headersTimeout = 35000;
server.listen(port, "127.0.0.1", () => {
  console.log(`serving ${root}`);
  console.log(`→ http://127.0.0.1:${port}/   (HTTP/1.1, keep-alive, concurrent)`);
});
