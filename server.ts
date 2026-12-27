import { createClerkClient } from "@clerk/backend";
import { loadEnvConfig } from "@next/env";
import next from "next";
import { createApi } from "./server/api";
import { clerkAuth } from "./server/auth";
import { Database } from "./server/database";
import { Jobs } from "./server/jobs";
import { startScheduler } from "./server/scheduler";
import { cloudMedia } from "./server/media";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw new Error(`Set ${key} before starting the web service.`);
  return value;
}

async function main() {
  const dev = process.env.NODE_ENV !== "production";
  loadEnvConfig(process.cwd(), dev);
  const port = Number(process.env.PORT || 3000);
  const hostname = "127.0.0.1";
  const origin = new URL(process.env.APP_ORIGIN || `http://${hostname}:${port}`).origin;
  required("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
  const secretKey = required("CLERK_SECRET_KEY");
  const auth = clerkAuth(origin, { secretKey });
  const clerk = createClerkClient({ secretKey });
  const media = cloudMedia(required("CLOUDINARY_CLOUD_NAME"), required("CLOUDINARY_API_KEY"), required("CLOUDINARY_API_SECRET"));
  const db = new Database(required("DATABASE_URL"));
  const jobs = new Jobs(db, media);
  const app = createApi(jobs, auth, origin);
  const ui = next({ dev, hostname, port });
  await ui.prepare();
  const handle = ui.getRequestHandler();
  app.use((req, res) => handle(req, res));
  await db.recover();
  const server = app.listen(port, hostname, () => console.log(`Browser Agent listening at ${origin}`));
  const stopScheduler = startScheduler(jobs, async userId => {
    const user = await clerk.users.getUser(userId);
    return !user.banned && !user.locked;
  });
  async function shutdown() {
    server.close();
    await stopScheduler();
    await jobs.stop();
    await db.client.$disconnect();
    await ui.close();
    process.exit(0);
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch(error => {
  console.error(error instanceof Error && error.message.startsWith("Set ") ? error.message :
    "Startup failed. Check the service configuration, database connectivity and migrations.");
  process.exit(1);
});
