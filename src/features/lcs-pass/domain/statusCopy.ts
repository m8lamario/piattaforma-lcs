import { it } from "@/shared/i18n/it";

function lookup(prefix: "lcsPassStatus" | "lcsPassBlock" | "lcsPassError", value: string) {
  const key = `${prefix}${value}` as keyof typeof it;
  const label = it[key];
  return typeof label === "string" ? label : null;
}

export function passDesiredStatusLabel(status: string) {
  return lookup("lcsPassStatus", status) ?? status;
}

export function passBlockedReasonLabel(reason: string) {
  return lookup("lcsPassBlock", reason) ?? reason;
}

export function passErrorCodeLabel(code: string) {
  return lookup("lcsPassError", code) ?? passBlockedReasonLabel(code);
}

export function passCategoryLabel(category: string) {
  if (category === "STAFF") return it.categoryStaff;
  if (category === "PLAYER") return it.categoryPlayer;
  return category;
}
