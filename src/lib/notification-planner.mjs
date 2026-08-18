const DAY_MS = 86_400_000;

function startOfDay(value) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function notificationTitle(alert, offset) {
  const subject = alert.reminderTitle || alert.title;
  if (offset === 0) return `${subject} vence hoje`;
  if (offset === 1) return `${subject} vence amanhã`;
  return `${subject} vence em ${offset} dias`;
}

export function notificationId(value) {
  let hash = 0;
  for (const char of String(value)) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return 100_000 + Math.abs(hash % 1_900_000_000);
}

export function planFinancialNotifications(alerts = [], referenceDate = new Date(), options = {}) {
  const hour = Number.isInteger(options.hour) ? options.hour : 9;
  const maxNotifications = Number.isInteger(options.maxNotifications) ? options.maxNotifications : 50;
  const alreadyNotified = options.alreadyNotified || (() => false);
  const todayKey = startOfDay(referenceDate).toISOString().slice(0, 10);
  const notifications = [];
  const immediateKeys = [];

  for (const alert of alerts) {
    if (notifications.length >= maxNotifications) break;
    if (alert.date) {
      const due = new Date(`${String(alert.date).slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00`);
      const daysUntilDue = Math.ceil((startOfDay(due) - startOfDay(referenceDate)) / DAY_MS);
      if (daysUntilDue >= 0) {
        for (const offset of [7, 3, 1, 0]) {
          if (offset > daysUntilDue || notifications.length >= maxNotifications) continue;
          const at = new Date(due);
          at.setDate(at.getDate() - offset);
          if (at <= referenceDate) continue;
          const scheduleKey = `${alert.key}:due-${offset}`;
          notifications.push({
            id: notificationId(scheduleKey),
            title: notificationTitle(alert, offset),
            body: alert.body,
            at,
            key: scheduleKey,
            target: alert.target
          });
        }
        continue;
      }
    }

    const dailyKey = `konta-notified:${alert.key}:${todayKey}`;
    if (alreadyNotified(dailyKey)) continue;
    notifications.push({
      id: notificationId(`${alert.key}:${todayKey}`),
      title: alert.title,
      body: alert.body,
      at: new Date(referenceDate.getTime() + 4_000 + notifications.length * 1_000),
      key: alert.key,
      target: alert.target
    });
    immediateKeys.push(dailyKey);
  }

  return { notifications, immediateKeys };
}
