import type { AttributeField } from "./marketplace";

function convertValue(type: string, value: string) {
  if (type === "toggle" && (value === "true" || value === "false")) {
    return value === "true";
  }
  if (
    type === "number" &&
    /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
  ) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return value;
}

// Keep numeric-looking model names and dropdown labels as strings.
export function parseAttributes(data: FormData) {
  const attributes: Record<string, unknown> = Object.create(null);
  for (const [name, raw] of data) {
    if (!name.startsWith("attribute:") || typeof raw !== "string") continue;
    const key = name.slice("attribute:".length);
    const value = raw.trim();
    if (value) {
      attributes[key] = convertValue(
        String(data.get(`attributeType:${key}`)),
        value,
      );
    }
  }
  return attributes;
}

export function attributeError(
  fields: AttributeField[],
  values: Record<string, unknown>,
) {
  for (const field of fields) {
    const raw = values[field.key];
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value == null || value === "") {
      if (field.required)
        return `${field.label} is required for this category.`;
      continue;
    }
    if (field.type === "number") {
      const number =
        typeof value === "string" ? convertValue("number", value) : value;
      if (!Number.isFinite(number))
        return `Enter a valid number for ${field.label}.`;
    } else if (field.type === "toggle") {
      if (typeof value !== "boolean")
        return `Choose Yes or No for ${field.label}.`;
    } else if (
      typeof value !== "string" ||
      (field.type === "select" && !field.options?.includes(value))
    ) {
      return `Enter a valid value for ${field.label}.`;
    }
  }
  return null;
}
