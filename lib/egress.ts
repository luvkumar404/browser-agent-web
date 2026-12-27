import { once } from "node:events";
import { createServer, request } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { resolveTarget } from "./safety";

// Playwright's route hook may only see the first request in a redirect chain.
// Gate every new connection too. Connect to a validated numeric address so
// neither Chromium nor the HTTP client can resolve the hostname a second time.
export async function egressProxy(domains: string[]) {
  const sockets = new Set<Socket>();
  const proxy = createServer(async (req, res) => {
    try {
      const { url, address } = await resolveTarget(req.url!, domains);
      if (url.protocol !== "http:" || res.destroyed) return res.destroy();
      const headers: typeof req.headers = { ...req.headers, host: url.host };
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      const upstream = request({
        host: address, port: Number(url.port || 80), path: url.pathname + url.search,
        method: req.method, headers, agent: false, timeout: 15000,
      }, response => {
        res.writeHead(response.statusCode!, response.headers);
        response.on("error", () => res.destroy()).pipe(res);
      });
      res.on("close", () => upstream.destroy());
      upstream.on("timeout", () => upstream.destroy());
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    } catch { res.destroy(); }
  });
  proxy.on("connection", client => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
  });
  proxy.on("connect", async (req, client, head) => {
    try {
      const authority = req.url!;
      if (!/^[a-z0-9.-]+:(80|443)$/i.test(authority)) return client.destroy();
      const { address } = await resolveTarget("https://" + authority, domains);
      if (client.destroyed) return;
      const upstream = connect(Number(authority.split(":")[1]), address, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        client.pipe(upstream).pipe(client);
      });
      upstream.setTimeout(30000, () => upstream.destroy());
      client.on("close", () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => client.destroy());
    } catch { client.destroy(); }
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  return {
    server: "http://127.0.0.1:" + (proxy.address() as AddressInfo).port,
    close() {
      proxy.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
