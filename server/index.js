const files = "__STATIC_FILES__";

const securityHeaders = {
  "content-security-policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https://xdnaspntufxmhggksziq.supabase.co wss://xdnaspntufxmhggksziq.supabase.co; manifest-src 'self'; upgrade-insecure-requests",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY"
};

const decode = (base64) => {
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

export default {
  async fetch(request) {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    const asset = files[pathname] || files["/index.html"];
    if (!asset) return new Response("Nexo Finanças indisponível.", { status: 503 });
    return new Response(decode(asset.body), {
      headers: {
        ...securityHeaders,
        "content-type": asset.type,
        "cache-control": pathname === "/index.html" || !files[pathname]
          ? "no-store"
          : "public, max-age=31536000, immutable"
      }
    });
  }
};
