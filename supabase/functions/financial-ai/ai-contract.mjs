export const ONLINE_AI_PROTOCOL = "online-v2";

export function validateChatRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.question !== "string") throw new Error("Envie uma mensagem de texto.");
  const question = body.question.trim();
  if (!question || question.length > 700) throw new Error("A mensagem deve ter entre 1 e 700 caracteres.");
  const history = body.history ?? [];
  if (!Array.isArray(history) || history.length > 10 || history.some((item) => !item || !["user", "model"].includes(item.role) || typeof item.text !== "string" || item.text.length > 500)) throw new Error("Histórico de conversa inválido.");
  return { question, history: history.filter((item) => item.text.trim()).map((item) => ({ role: item.role, parts: [{ text: item.text.trim() }] })) };
}

export function validateEntryDraft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Registro inválido.");
  const { direction, amount, description, category, occurred_at } = value;
  if (!["income", "expense"].includes(direction)) throw new Error("Escolha receita ou despesa.");
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01 || amount > 999999999.99 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001) throw new Error("Informe um valor válido em reais, com até duas casas decimais.");
  if (typeof description !== "string" || !description.trim() || description.length > 160 || typeof category !== "string" || !category.trim() || category.length > 60) throw new Error("Confira a descrição e a categoria.");
  if (typeof occurred_at !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(occurred_at)) throw new Error("Confira a data do registro.");
  const day = occurred_at.slice(0, 10);
  const parsedDay = new Date(`${day}T12:00:00Z`);
  if (!Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== day || !Number.isFinite(new Date(occurred_at).getTime())) throw new Error("A data do registro não existe.");
  return { direction, amount, description: description.trim(), category: category.trim(), occurred_at: occurred_at.length === 10 ? `${day}T12:00:00-03:00` : occurred_at };
}

export function parseOnlineAnswer(raw) {
  const result = JSON.parse(raw);
  if (!result || typeof result.answer !== "string" || !result.answer.trim() || result.answer.length > 5000 || !Object.hasOwn(result, "proposedEntry")) throw new Error("Resposta inválida da IA.");
  return { answer: result.answer.trim(), proposedEntry: result.proposedEntry === null ? null : validateEntryDraft(result.proposedEntry) };
}

export const onlineAnswerSchema = {
  type: "object",
  properties: {
    answer: { type: "string" },
    proposedEntry: {
      anyOf: [{ type: "null" }, {
        type: "object",
        properties: {
          direction: { type: "string", enum: ["income", "expense"] },
          amount: { type: "number" }, description: { type: "string" }, category: { type: "string" },
          occurred_at: { type: "string", description: "Data YYYY-MM-DD do registro" }
        },
        required: ["direction", "amount", "description", "category", "occurred_at"], additionalProperties: false
      }]
    }
  },
  required: ["answer", "proposedEntry"], additionalProperties: false
};
