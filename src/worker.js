import { getAssetFromKV } from "@cloudflare/kv-asset-handler";
import manifestJSON from "__STATIC_CONTENT_MANIFEST";
const assetManifest = JSON.parse(manifestJSON);

/* ---------------- CORS HEADERS ---------------- */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

/* -------- Helper: ArrayBuffer → Base64 -------- */
function arrayBufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    /* ---------- PREFLIGHT (CORS) ---------- */
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    /* ---------- STATUS CHECK (ENHANCED) ---------- */
    if (pathname === "/api/status") {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "moecounter",
          timestamp: Date.now(),
        }),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
          },
        }
      );
    }

    /* ---------- API: MOECOUNTER ---------- */
    if (pathname.startsWith("/api/v2/moecounter")) {
      try {
        const theme = url.searchParams.get("theme") || "default";
        const numberParam = url.searchParams.get("number");
        const length = parseInt(url.searchParams.get("length") || "6", 10);
        const isIncrement = pathname.endsWith("/increment");

        // Optional per-counter name (fallback to theme)
        const name = url.searchParams.get("name");
        const storageKey = name || theme;

        // Basic security
        if (!/^[a-zA-Z0-9_-]+$/.test(theme)) {
          return new Response("Invalid theme", {
            status: 400,
            headers: corsHeaders,
          });
        }

        /* ----- Determine counter value ----- */
        let value;
        if (numberParam !== null) {
          value = numberParam;
        } else if (isIncrement) {
          const kv = await env.COUNTER_KV.get(storageKey);
          const count = (kv ? parseInt(kv, 10) : 0) + 1;
          await env.COUNTER_KV.put(storageKey, count.toString());
          value = count.toString();
        } else {
          value = (await env.COUNTER_KV.get(storageKey)) || "0";
        }

        const digits = value
          .padStart(length, "0")
          .slice(-length)
          .split("");

        /* ----- Load digit GIFs (Base64) ----- */
        const base64Images = await Promise.all(
          digits.map(async (d) => {
            const assetPath = `${theme}/${d}.gif`;
            const key = assetManifest[assetPath];
            if (!key) return null;

            const buffer = await env.__STATIC_CONTENT.get(key, {
              type: "arrayBuffer",
            });
            if (!buffer) return null;

            return `data:image/gif;base64,${arrayBufferToBase64(buffer)}`;
          })
        );

        /* ----- SVG dimensions ----- */
        const itemWidth = 45;
        const itemHeight = 100;
        const totalWidth = itemWidth * digits.length;

        /* ----- Generate SVG ----- */
        let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${itemHeight}">`;
        let x = 0;

        for (const img of base64Images) {
          if (img) {
            svg += `<image x="${x}" y="0" width="${itemWidth}" height="${itemHeight}" href="${img}" />`;
          }
          x += itemWidth;
        }

        svg += `</svg>`;

        return new Response(svg, {
          headers: {
            ...corsHeaders,
            "Content-Type": "image/svg+xml",
            "Cache-Control": "no-store",
          },
        });
      } catch (e) {
        return new Response(`API error: ${e.message}`, {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    /* ---------- STATIC FILES ---------- */
    try {
      const res = await getAssetFromKV(
        { request, waitUntil: ctx.waitUntil.bind(ctx) },
        {
          ASSET_NAMESPACE: env.__STATIC_CONTENT,
          ASSET_MANIFEST: assetManifest,
        }
      );

      const headers = new Headers(res.headers);
      Object.entries(corsHeaders).forEach(([k, v]) =>
        headers.set(k, v)
      );

      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    } catch {
      return new Response("Not Found", {
        status: 404,
        headers: corsHeaders,
      });
    }
  },
};