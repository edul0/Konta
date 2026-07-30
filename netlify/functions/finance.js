import { getConnectionString } from "@netlify/database";
import { getUser } from "@netlify/identity";
import pg from "pg";
import crypto from "node:crypto";

const pool = new pg.Pool({
  connectionString: getConnectionString(),
  ssl: { rejectUnauthorized: true },
  max: 4
});

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store" }
});

export default async (request) => {
  const user = await getUser();
  if (!user) return json({ error: "Não autorizado" }, 401);

  const userId = user.id;
  const emailHash = crypto.createHash("sha256").update(user.email.toLowerCase()).digest("hex");
  const client = await pool.connect();

  try {
    await client.query("begin");
    await client.query(
      `insert into profiles (user_id, email_hash) values ($1, $2)
       on conflict (user_id) do update set email_hash = excluded.email_hash, updated_at = now()`,
      [userId, emailHash]
    );

    if (request.method === "GET") {
      const [accounts, transactions, goals] = await Promise.all([
        client.query("select id, institution_name, account_label, account_type, currency, current_balance, balance_updated_at, connection_status from financial_accounts where user_id = $1 order by created_at", [userId]),
        client.query("select id, account_id, direction, source, amount, currency, description, category, occurred_at, pending from transactions where user_id = $1 order by occurred_at desc limit 100", [userId]),
        client.query("select id, title, target_amount, current_amount, currency, target_date, status from financial_goals where user_id = $1 order by created_at desc", [userId])
      ]);
      await client.query(
        "insert into audit_events (user_id, actor_type, action, resource_type, purpose, fields_accessed) values ($1,'user','read','financial_dashboard','display_dashboard',$2)",
        [userId, ["accounts", "transactions", "goals"]]
      );
      await client.query("commit");
      return json({ accounts: accounts.rows, transactions: transactions.rows, goals: goals.rows });
    }

    if (request.method === "POST") {
      const body = await request.json();
      if (body.type === "goal") {
        if (!body.title || !Number.isFinite(Number(body.targetAmount)) || Number(body.targetAmount) <= 0) {
          await client.query("rollback");
          return json({ error: "Objetivo inválido" }, 400);
        }
        const result = await client.query(
          `insert into financial_goals (user_id,title,target_amount,target_date)
           values ($1,$2,$3,$4) returning id,title,target_amount,current_amount,currency,target_date,status`,
          [userId, String(body.title).slice(0, 120), Number(body.targetAmount), body.targetDate || null]
        );
        await client.query("commit");
        return json(result.rows[0], 201);
      }
      await client.query("rollback");
      return json({ error: "Operação não permitida" }, 400);
    }

    await client.query("rollback");
    return json({ error: "Método não permitido" }, 405);
  } catch {
    await client.query("rollback");
    return json({ error: "Falha segura ao processar a solicitação" }, 500);
  } finally {
    client.release();
  }
};

export const config = { path: "/api/finance" };
