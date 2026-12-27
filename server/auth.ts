import { verifyToken } from "@clerk/backend";

export type Authenticate = (token: string) => Promise<{ userId: string; expires: number }>;

export function clerkAuth(origin: string, keys: { secretKey: string } | { jwtKey: string }): Authenticate {
  return async token => {
    const claims = await verifyToken(token, { ...keys, authorizedParties: [origin], clockSkewInMs: 0 });
    if (!claims.sub || !claims.sid || claims.sts === "pending" || claims.azp !== origin ||
        !claims.exp || claims.exp * 1000 <= Date.now()) throw new Error("Invalid session");
    return { userId: claims.sub, expires: claims.exp * 1000 };
  };
}
