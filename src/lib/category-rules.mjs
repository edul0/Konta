export function normalizeRuleText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchCategoryRule(description, rules = []) {
  const normalizedDescription = normalizeRuleText(description);
  if (!normalizedDescription) return null;

  return [...rules]
    .filter((rule) => rule?.active !== false && normalizeRuleText(rule?.pattern))
    .sort((left, right) =>
      Number(right.priority || 0) - Number(left.priority || 0)
      || normalizeRuleText(right.pattern).length - normalizeRuleText(left.pattern).length
      || String(left.id || "").localeCompare(String(right.id || ""))
    )
    .find((rule) => normalizedDescription.includes(normalizeRuleText(rule.pattern))) || null;
}

export function categoryForDescription(description, fallback, rules = []) {
  return matchCategoryRule(description, rules)?.category || fallback;
}
