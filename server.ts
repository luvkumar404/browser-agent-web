import { createClerkClient } from "@clerk/backend";
import { loadEnvConfig } from "@next/env";
import { Prisma } from "@prisma/client";
import next from "next";
import { createApi } from "./server/api";
import { appOrigins, clerkAuth } from "./server/auth";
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
  const origins = appOrigins(process.env.APP_ORIGIN || `http://${hostname}:${port}`, dev);
  required("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
  const secretKey = required("CLERK_SECRET_KEY");
  const auth = clerkAuth(origins, { secretKey });
  const clerk = createClerkClient({ secretKey });
  const media = cloudMedia(required("CLOUDINARY_CLOUD_NAME"), required("CLOUDINARY_API_KEY"), required("CLOUDINARY_API_SECRET"));
  const db = new Database(required("DATABASE_URL"));
  const jobs = new Jobs(db, media);
  const app = createApi(jobs, auth, origins);
  const ui = next({ dev, hostname, port });
  await ui.prepare();
  const handle = ui.getRequestHandler();
  app.use((req, res) => handle(req, res));
  await db.recover();
  const server = app.listen(port, hostname, () => console.log(`Browser Agent listening at ${origins[0]}`));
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

function startupMessage(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // The driver's message may include connection details.
    switch (error.code) {
      case "P2021":
      case "P2022":
        return `Startup failed (${error.code}). A database table or column is missing. Check that DATABASE_URL and DIRECT_URL point to the same dedicated database, then run npm run db:migrate.`;
      case "P1001":
        return "Startup failed (P1001). Cannot reach PostgreSQL. Check DATABASE_URL and network connectivity.";
      case "P1000":
        return "Startup failed (P1000). PostgreSQL authentication failed. Check the credentials in DATABASE_URL.";
    }
  }
  if (error instanceof Error && error.message.startsWith("Set ")) return error.message;
  return "Startup failed. Check the service configuration, database connectivity and migrations.";
}

main().catch(error => {
  console.error(startupMessage(error));
  process.exit(1);
});
