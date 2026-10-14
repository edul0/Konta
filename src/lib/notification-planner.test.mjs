import test from "node:test";
import assert from "node:assert/strict";
import { notificationId, planFinancialNotifications } from "./notification-planner.mjs";

test("programa lembretes de 7, 3, 1 dia e no vencimento", () => {
  const reference = new Date("2026-08-18T08:00:00");
  const result = planFinancialNotifications([{
    key: "installment:1:2026-08-25",
    title: "Parcela vence em 7 dias",
    reminderTitle: "Parcela 2 de 6",
    body: "Notebook · R$ 200,00",
    date: "2026-08-25",
    target: "Planejamento"
  }], reference);

  assert.deepEqual(result.notifications.map((item) => item.title), [
    "Parcela 2 de 6 vence em 7 dias",
    "Parcela 2 de 6 vence em 3 dias",
    "Parcela 2 de 6 vence amanhã",
    "Parcela 2 de 6 vence hoje"
  ]);
  assert.equal(result.notifications[0].at.toISOString(), new Date("2026-08-18T09:00:00").toISOString());
  assert.equal(result.immediateKeys.length, 0);
});

test("não repete alerta imediato já apresentado no mesmo dia", () => {
  const reference = new Date("2026-08-18T10:00:00");
  const alert = { key: "budget:food", title: "Limite atingido", body: "100% usado", target: "Orçamento" };
  const result = planFinancialNotifications([alert], reference, {
    alreadyNotified: (key) => key === "konta-notified:budget:food:2026-08-18"
  });
  assert.equal(result.notifications.length, 0);
});

test("mantém ids estáveis e respeita o limite do aparelho", () => {
  assert.equal(notificationId("aviso"), notificationId("aviso"));
  const alerts = Array.from({ length: 20 }, (_, index) => ({
    key: `alert:${index}`, title: `Aviso ${index}`, body: "Revisar", target: "Planejamento"
  }));
  const result = planFinancialNotifications(alerts, new Date("2026-08-18T10:00:00"), { maxNotifications: 8 });
  assert.equal(result.notifications.length, 8);
});
