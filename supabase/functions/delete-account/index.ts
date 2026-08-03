import "@supabase/functions-js/edge-runtime.d.ts"
import { withSupabase } from "@supabase/server"

const noStoreHeaders = { "cache-control": "no-store" }

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") {
      return Response.json({ error: "Método não permitido" }, { status: 405, headers: noStoreHeaders })
    }

    const body = await req.json().catch(() => ({}))
    if (body?.confirmation !== "EXCLUIR MINHA CONTA") {
      return Response.json({ error: "Confirmação inválida" }, { status: 400, headers: noStoreHeaders })
    }

    const userId = ctx.userClaims?.id
    const issuedAt = Number(ctx.jwtClaims?.iat || 0)
    if (!userId) {
      return Response.json({ error: "Sessão inválida" }, { status: 401, headers: noStoreHeaders })
    }
    if (!issuedAt || Date.now() / 1000 - issuedAt > 300) {
      return Response.json({ error: "Confirme sua senha novamente" }, { status: 403, headers: noStoreHeaders })
    }

    const { error } = await ctx.supabaseAdmin.auth.admin.deleteUser(userId)
    if (error) {
      console.error("delete-account failed", error.code || error.name)
      return Response.json({ error: "Não foi possível excluir a conta" }, { status: 500, headers: noStoreHeaders })
    }

    return Response.json({ deleted: true }, { headers: noStoreHeaders })
  }),
}
