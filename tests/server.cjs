const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/js/app.js", ["js/app.js", "text/javascript"]],
  ["/js/config.js", ["js/config.js", "text/javascript"]],
  ["/js/scoring.js", ["js/scoring.js", "text/javascript"]]
]);

http.createServer(async (request, response) => {
  const file = files.get(new URL(request.url, "http://localhost").pathname);
  if (!file || !["GET", "HEAD"].includes(request.method)) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    const content = await fs.readFile(path.join(root, file[0]));
    response.writeHead(200, { "Content-Type": `${file[1]}; charset=utf-8`, "Cache-Control": "no-store" });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch (error) {
    console.error(`Could not serve ${file[0]}:`, error);
    response.writeHead(500).end("Could not read application file");
  }
}).listen(4173, "127.0.0.1", () => console.log("Impact scoring: http://127.0.0.1:4173"));
