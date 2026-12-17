// serve-clone — servidor estático para espelho de site pesado.
//
// POR QUE ISTO EXISTE: `python -m http.server` fala HTTP/1.0 SEM keep-alive e abre uma
// conexão nova por arquivo. Num clone com centenas de imagens e texturas grandes isso
// vira fila, e o resultado engana: a página monta pela metade e a seção que perdeu a
// corrida aparece VAZIA, parecendo defeito de cópia.
// Custou horas num clone de site Webflow: uma galeria ficava vazia; com
// espera de 38s ela aparecia inteira. O espelho estava 1:1 desde sempre.
//
// Uso: node serve-clone.mjs --dir MIRROR/site [--port 8124]
import { createServer } from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const raiz = resolve(arg("dir", "."));
const porta = parseInt(arg("port", "8124"), 10);

const TIPOS = {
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

const servidor = createServer((req, res) => {
  let caminho;
  try { caminho = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { caminho = req.url; }
  if (caminho.endsWith("/")) caminho += "index.html";

  // Guarda de travessia: resolve e exige que o alvo continue DENTRO da raiz.
  const alvo = resolve(join(raiz, caminho));
  if (alvo !== raiz && !alvo.startsWith(raiz + sep)) {
    res.writeHead(403).end("fora da raiz");
    return;
  }
  if (!existsSync(alvo) || !statSync(alvo).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("404");
    return;
  }
  const info = statSync(alvo);
  res.writeHead(200, {
    "content-type": TIPOS[extname(alvo).toLowerCase()] || "application/octet-stream",
    "content-length": info.size,
    // [PT-BR] NUNCA cachear: o espelho é re-gerado a cada correção, e cache faz o
    // navegador do dono continuar servindo o arquivo ERRADO depois do conserto. Custou
    // uma rodada inteira: num perfil limpo a galeria aparecia certa e no perfil com cache aparecia
    // preta, porque o Chrome dele guardou o SVG de máscara quebrado por 1 hora.
    "cache-control": "no-store, no-cache, must-revalidate",
    "pragma": "no-cache",
    "connection": "keep-alive",
  });
  createReadStream(alvo)
    .on("error", (e) => { console.error(`read failed ${alvo}: ${e.message}`); res.destroy(); })
    .pipe(res);
});

servidor.keepAliveTimeout = 30000;
servidor.headersTimeout = 35000;
servidor.listen(porta, "127.0.0.1", () => {
  console.log(`servindo ${raiz}`);
  console.log(`→ http://127.0.0.1:${porta}/   (HTTP/1.1, keep-alive, concorrente)`);
});
