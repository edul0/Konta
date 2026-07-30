const files = "__STATIC_FILES__";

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
        "content-type": asset.type,
        "cache-control": pathname === "/index.html" || !files[pathname]
          ? "no-store"
          : "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin"
      }
    });
  }
};
