import { verifyToken } from "@clerk/backend";

export type Authenticate = (token: string) => Promise<{ userId: string; expires: number }>;

export function appOrigins(origin: string, dev: boolean) {
  const url = new URL(origin);
  if (!dev || url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    return [url.origin];
  }
  const primary = url.origin;
  url.hostname = url.hostname === "localhost" ? "127.0.0.1" : "localhost";
  return [primary, url.origin];
}

export function clerkAuth(origins: string[], keys: { secretKey: string } | { jwtKey: string }): Authenticate {
  return async token => {
    const claims = await verifyToken(token, { ...keys, authorizedParties: origins, clockSkewInMs: 0 });
    if (!claims.sub || !claims.sid || claims.sts === "pending" || !claims.azp || !origins.includes(claims.azp) ||
        !claims.exp || claims.exp * 1000 <= Date.now()) throw new Error("Invalid session");
    return { userId: claims.sub, expires: claims.exp * 1000 };
  };
}
