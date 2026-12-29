import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";

export interface Seen {
  host: string;
  path: string;
  method: string;
  headers: IncomingHttpHeaders;
}

/**
 * A local site that answers for every host name mapped to it and remembers each request:
 * `/echo` returns the request headers, `/hop` redirects to `/echo`, `/file.js` sets a global,
 * any other path is an HTML page.
 */
export async function startServer(port: number) {
  const seen: Seen[] = [];
  const record = (request: IncomingMessage) =>
    seen.push({
      host: request.headers.host ?? "",
      path: request.url ?? "",
      method: request.method ?? "",
      headers: request.headers,
    });
  const server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0];
    // The browser asks for this by itself at unpredictable times.
    if (path !== "/favicon.ico") {
      record(request);
    }
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-expose-headers", "*");
    response.setHeader("cache-control", "no-store");
    response.setHeader("x-server", "original");
    if (path?.endsWith("/echo")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(request.headers));
    } else if (path === "/hop") {
      response.writeHead(302, { location: "/echo" });
      response.end();
    } else if (path?.endsWith(".js")) {
      response.setHeader("content-type", "text/javascript");
      response.end(`window.loadedFrom = ${JSON.stringify(path)};`);
    } else {
      response.setHeader("content-type", "text/html");
      response.end(
        `<!doctype html><title>page</title><h1>${request.headers["x-page"] ?? "plain"}</h1>`,
      );
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
  return {
    seen,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
