import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { createApi } from "../server/api";
import { appOrigins, clerkAuth } from "../server/auth";
import { Database } from "../server/database";
import { Jobs } from "../server/jobs";
import type { Screenshots } from "../server/media";

export async function fixture(withUi = false) {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("Set TEST_DATABASE_URL to an empty, migrated local test database.");
  }
  const db = new Database(url);
  if (await db.client.run.count()) throw new Error("Use an empty test database.");
  const images = new Map<string, Buffer>();
  const media: Screenshots = {
    async remove(id) {
      for (const key of images.keys()) if (key.startsWith(id + "/")) images.delete(key);
    },
    async upload(id, index, bytes) { images.set(id + "/" + index, bytes); },
    async read(id, index) { return images.get(id + "/" + index) ?? null; },
  };
  const jobs = new Jobs(db, media);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwtKey = publicKey.export({ type: "spki", format: "pem" }).toString();
  const origin = "http://127.0.0.1:" + (withUi ? 34918 : 34917);
  function token(sub: string, overrides = {}) {
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const claims = { sub, sid: "sess_test", azp: origin, iss: "https://fixture.clerk.accounts.dev",
      iat: now, nbf: now - 1, exp: now + 180, ...overrides };
    const data = encode({ alg: "RS256", typ: "JWT", kid: "test", cat: "cl_B7d4PD111AAA" }) + "." + encode(claims);
    return data + "." + sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url");
  }
  const origins = appOrigins(origin, true);
  const app = createApi(jobs, clerkAuth(origins, { jwtKey }), origins);
  let ui: ReturnType<typeof import("next").default> | undefined;
  if (withUi) {
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_" + Buffer.from("fixture.clerk.accounts.dev$").toString("base64");
    const next = (await import("next")).default;
    ui = next({ dev: true, hostname: "127.0.0.1", port: 34918 });
    await ui.prepare();
    const handler = ui.getRequestHandler();
    app.use((req, res) => handler(req, res));
  }
  const server = app.listen(Number(new URL(origin).port), "127.0.0.1");
  await once(server, "listening");
  return {
    origin, token, images, db, jobs,
    async close() {
      server.close();
      server.closeAllConnections();
      await jobs.stop();
      await db.client.template.deleteMany({ where: { userId: { in: ["user_fixture_a", "user_fixture_b"] } } });
      await db.client.run.deleteMany({ where: { userId: { in: ["user_fixture_a", "user_fixture_b"] } } });
      await db.client.$disconnect();
      await ui?.close();
    },
  };
}
