// Path helpers for mirror-site. Every file name here comes from a third-party URL, so the
// helpers treat it as hostile: no segment may climb out of the mirror folder.
import path from "node:path";

const FORBIDDEN_ON_WINDOWS = /[<>:"|?*\x00-\x1f\\]/g;

// Decode %xx so the file on disk matches what a static server looks up, then sanitize each
// segment: drop "." and "..", and replace characters Windows rejects (and "\").
export function decodePath(p) {
  let d;
  try { d = decodeURIComponent(p); } catch { d = p; }
  return d
    .split("/")
    .map((seg) => seg.replace(FORBIDDEN_ON_WINDOWS, "_"))
    .filter((seg) => seg !== "." && seg !== "..")
    .join("/");
}

// Same-origin asset URL -> local relative path (query dropped; directory URLs become index.html).
export function urlToLocalPath(u, origin) {
  let p = u.slice(origin.length);
  const q = p.indexOf("?");
  if (q >= 0) p = p.slice(0, q);
  if (p === "" || p.endsWith("/")) p += "index.html";
  return decodePath(p).replace(/^\/+/, "");
}

// Asset from another host -> _cdn/<host>/<path>, served from the mirror root as /_cdn/...
export function cdnLocalPath(u) {
  const url = new URL(u);
  let p = url.pathname;
  if (p === "" || p.endsWith("/")) p += "index.html";
  const host = url.host.replace(FORBIDDEN_ON_WINDOWS, "_");
  return path.posix.join("_cdn", host, decodePath(p)).replace(/^\/+/, "");
}

// Absolute destination inside root, or null when the relative path would escape it.
export function safeDest(root, rel) {
  const base = path.resolve(root);
  const dest = path.resolve(base, rel);
  return dest.startsWith(base + path.sep) ? dest : null;
}

// Loopback, private, link-local and unspecified hosts. A hostile page can declare such URLs
// in its HTML/CSS; the mirror must not fetch them on its behalf.
export function isPrivateHost(host) {
  let h = host.toLowerCase();
  if (h.startsWith("[")) h = h.slice(1, h.indexOf("]")); // [ipv6]:port
  else if (h.split(":").length === 2) h = h.split(":")[0]; // name:port or ipv4:port
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1" || h === "0.0.0.0" || h === "::") return true;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return /^f[cd][0-9a-f]{2}:/.test(h) || h.startsWith("fe80:");
}
