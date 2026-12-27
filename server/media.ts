import { v2 as cloudinary } from "cloudinary";
import type { Storage } from "../lib/runner";
import { RunError } from "../lib/reliability";

export type Screenshots = {
  remove: (id: string) => Promise<void>;
  upload: Storage["screenshot"];
  read: (id: string, index: string) => Promise<Buffer | null>;
};
const publicId = (id: string, index: string) => `browser-agent/${id}/${index}`;

export function signedDownload(id: string, index: string) {
  return cloudinary.utils.private_download_url(publicId(id, index), "jpg", {
    type: "authenticated", resource_type: "image", expires_at: Math.floor(Date.now() / 1000) + 60,
  });
}

export function cloudMedia(cloud_name: string, api_key: string, api_secret: string): Screenshots {
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  return {
    async remove(id) {
      const result = await cloudinary.api.delete_resources_by_prefix("browser-agent/" + id + "/", {
        type: "authenticated", resource_type: "image", invalidate: true,
      });
      if (result.partial || result.next_cursor) throw new Error("Incomplete screenshot deletion.");
    },
    async upload(id, index, image, signal) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new RunError("storage", "Could not store the private screenshot."));
        const stream = cloudinary.uploader.upload_stream({
          public_id: publicId(id, index), resource_type: "image", type: "authenticated",
          overwrite: false, format: "jpg", timeout: 15000,
        }, (error, result) => {
          signal.removeEventListener("abort", abort);
          if (error || result?.type !== "authenticated") fail();
          else resolve();
        });
        function abort() { stream.destroy(); reject(signal.reason); }
        signal.addEventListener("abort", abort, { once: true });
        stream.on("error", fail).end(image);
      });
    },
    async read(id, index) {
      // Keep the short-lived signed capability on the server. The browser can
      // only reuse the owner-checked app path, including in a new tab.
      const response = await fetch(signedDownload(id, index), { signal: AbortSignal.timeout(15000), cache: "no-store" });
      if (response.status === 404) return null;
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/jpeg")) throw new Error("Screenshot unavailable");
      return Buffer.from(await response.arrayBuffer());
    },
  };
}
