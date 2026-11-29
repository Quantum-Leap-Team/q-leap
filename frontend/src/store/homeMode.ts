export type HomeMode = "holding" | "company";

export function restoreHomeMode(companyIds: string[], savedMode: unknown, role?: string): HomeMode {
  return role === "owner" && companyIds.length > 1 && savedMode !== "company" ? "holding" : "company";
}

export function restoreCompanyId(companyIds: string[], savedId: string, demoCatalog: boolean) {
  return typeof savedId === "string" && savedId && (companyIds.includes(savedId) || demoCatalog) ? savedId : companyIds[0] || "";
}
