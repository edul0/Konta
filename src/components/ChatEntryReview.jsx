import { validateEntryDraft } from "../../supabase/functions/financial-ai/ai-contract.mjs";

export default function ChatEntryReview({ entry, onChange, onConfirm, onCancel, busy, possibleDuplicate }) {
  const validDate = Number.isFinite(new Date(entry.occurred_at).getTime());
  const date = validDate ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(entry.occurred_at)) : "";
  let validationError = "";
  try { validateEntryDraft({ ...entry, amount: Number(entry.amount) }); } catch (error) { validationError = error.message; }
  const valid = !validationError;
  return <section className="chat-entry-review" aria-label="Revisar movimentação antes de registrar">
    <span>REVISE ANTES DE REGISTRAR</span>
    <label>Tipo<select disabled={busy} value={entry.direction} onChange={(event) => onChange({ ...entry, direction: event.target.value })}><option value="expense">Despesa</option><option value="income">Receita</option></select></label>
    <label>Descrição<input disabled={busy} maxLength={160} value={entry.description} onChange={(event) => onChange({ ...entry, description: event.target.value })}/></label>
    <div className="chat-review-fields">
      <label>Valor (R$)<input disabled={busy} type="number" min="0.01" step="0.01" inputMode="decimal" value={entry.amount || ""} onChange={(event) => onChange({ ...entry, amount: event.target.value })}/></label>
      <label>Data<input disabled={busy} type="date" value={date} onChange={(event) => onChange({ ...entry, occurred_at: event.target.value ? `${event.target.value}T12:00:00-03:00` : "" })}/></label>
    </div>
    <label>Categoria<input disabled={busy} maxLength={60} value={entry.category} onChange={(event) => onChange({ ...entry, category: event.target.value })}/></label>
    {validationError && <p role="status">{validationError}</p>}
    {possibleDuplicate && <p role="status" className="chat-duplicate-warning">Há um registro parecido com o mesmo valor, descrição e data. Confira se este gasto já foi cadastrado.</p>}
    <span>Você está atualizando seu controle de gastos. Nenhum dinheiro será movimentado.</span>
    <div><button disabled={busy || !valid} onClick={onConfirm}>Confirmar registro</button><button disabled={busy} onClick={onCancel}>Cancelar</button></div>
  </section>;
}
