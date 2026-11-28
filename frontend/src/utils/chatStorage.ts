import { useAppStore } from "../store/useAppStore";
import type { AssistResponse } from "../types/api";
import { isoNow, short } from "./format";

export interface ChatLogEntry {
  role: "user" | "ai";
  text?: string;
  r?: AssistResponse;
  error?: string;
  t: string;
}

export interface ChatFolder {
  id: string;
  name: string;
  companyId?: string;
  createdAt: string;
}

export interface InsightChatContext {
  eventId: string;
  role: string;
  insightId: string;
}

export interface ChatThread {
  context?: InsightChatContext;
  id: string;
  companyId: string;
  folderId?: string;
  title: string;
  customTitle?: boolean;
  createdAt: string;
  updatedAt: string;
  entries: ChatLogEntry[];
}

// Unowned legacy keys remain intact. A company's ID cannot prove chat ownership.
function accountStorageKey(key: string, account = useAppStore.getState().me?.user.id) {
  if (!account) throw new Error("Для истории чатов требуется вход");
  return `qleap.chat.account.${encodeURIComponent(account)}.${key}`;
}

export function loadChatFolders(): ChatFolder[] {
  try {
    const raw = localStorage.getItem(accountStorageKey("folders"));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveChatFolders(folders: ChatFolder[]): void {
  try {
    localStorage.setItem(accountStorageKey("folders"), JSON.stringify(folders.slice(0, 40)));
  } catch {
    // ignore
  }
}

export function createChatFolder(name: string, companyId = ""): ChatFolder {
  const folder: ChatFolder = {
    id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 50) || "Новая папка",
    companyId: companyId || "",
    createdAt: isoNow(),
  };
  saveChatFolders([...loadChatFolders(), folder]);
  return folder;
}

export function renameChatFolder(folderId: string, name: string): ChatFolder[] {
  const cleaned = name.trim().slice(0, 50);
  const folders = loadChatFolders().map((f) =>
    f.id === folderId && cleaned ? { ...f, name: cleaned } : f
  );
  saveChatFolders(folders);
  return folders;
}

export function deleteChatFolder(folderId: string): {
  folders: ChatFolder[];
  threads: ChatThread[];
} {
  const folders = loadChatFolders().filter((f) => f.id !== folderId);
  saveChatFolders(folders);
  const threads = loadChatThreads().map((t) =>
    t.folderId === folderId ? { ...t, folderId: "" } : t
  );
  saveChatThreads(threads);
  return { folders, threads };
}

export function loadChatThreads(account?: string): ChatThread[] {
  try {
    const raw = localStorage.getItem(accountStorageKey("threads", account));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveChatThreads(threads: ChatThread[], account?: string): void {
  try {
    localStorage.setItem(accountStorageKey("threads", account), JSON.stringify(threads.slice(0, 60)));
  } catch {
    // ignore
  }
}

function threadTitleFromEntries(entries: ChatLogEntry[]): string {
  const firstUser = entries.find((e) => e.role === "user" && e.text?.trim());
  return firstUser?.text ? short(firstUser.text.trim(), 42) : "Новый чат";
}

export function createChatThread(companyId = "", folderId = ""): ChatThread {
  const now = isoNow();
  const thread: ChatThread = {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    companyId,
    folderId: folderId || "",
    title: "Новый чат",
    createdAt: now,
    updatedAt: now,
    entries: [],
  };
  saveChatThreads([thread, ...loadChatThreads()]);
  return thread;
}

export function moveChatThreadToFolder(
  threadId: string,
  folderId: string,
  inheritCompanyId?: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    threads[idx] = {
      ...threads[idx],
      folderId: folderId || "",
      companyId:
        inheritCompanyId !== undefined && !threads[idx].companyId
          ? inheritCompanyId
          : threads[idx].companyId,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function updateChatThreadCompany(
  threadId: string,
  companyId: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0 && !threads[idx].context) {
    threads[idx] = {
      ...threads[idx],
      companyId,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function renameChatThread(
  threadId: string,
  rawTitle: string
): ChatThread[] {
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    const cleaned = rawTitle.trim().slice(0, 80);
    const hasCustom = Boolean(cleaned);
    threads[idx] = {
      ...threads[idx],
      title: hasCustom ? cleaned : threadTitleFromEntries(threads[idx].entries),
      customTitle: hasCustom,
      updatedAt: isoNow(),
    };
    saveChatThreads(threads);
  }
  return threads;
}

export function getChatThread(threadId: string): ChatThread | undefined {
  return loadChatThreads().find((t) => t.id === threadId);
}

export function saveChatThreadEntries(
  threadId: string,
  companyId: string,
  entries: ChatLogEntry[]
): void {
  const trimmed = entries.slice(-40);
  const now = trimmed[trimmed.length - 1]?.t || isoNow();
  const threads = loadChatThreads();
  const idx = threads.findIndex((t) => t.id === threadId);
  if (idx >= 0) {
    const existing = threads[idx];
    threads[idx] = {
      ...existing,
      companyId,
      title: existing.customTitle
        ? existing.title
        : threadTitleFromEntries(trimmed),
      updatedAt: now,
      entries: trimmed,
    };
  } else {
    threads.unshift({
      id: threadId,
      companyId,
      title: threadTitleFromEntries(trimmed),
      createdAt: now,
      updatedAt: now,
      entries: trimmed,
    });
  }
  saveChatThreads(threads);
  if (companyId && !threads.find((thread) => thread.id === threadId)?.context) {
    saveCompanyChatLog(companyId, trimmed);
  }
}

export function deleteChatThread(threadId: string): ChatThread[] {
  const threads = loadChatThreads();
  const target = threads.find((t) => t.id === threadId);
  const remaining = threads.filter((t) => t.id !== threadId);
  saveChatThreads(remaining);
  if (target?.companyId && !target.context) {
    const nextForCompany = remaining.find(
      (t) => t.companyId === target.companyId && !t.context
    );
    if (nextForCompany) {
      saveCompanyChatLog(target.companyId, nextForCompany.entries);
    } else {
      try {
        localStorage.removeItem(accountStorageKey(`company.${target.companyId}`));
      } catch {
        // ignore
      }
    }
  }
  return remaining;
}

export function loadCompanyChatLog(companyId: string): ChatLogEntry[] {
  try {
    const raw = localStorage.getItem(accountStorageKey(`company.${companyId}`));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCompanyChatLog(
  companyId: string,
  entries: ChatLogEntry[]
): void {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(accountStorageKey(`company.${companyId}`));
    } else {
      localStorage.setItem(
        accountStorageKey(`company.${companyId}`),
        JSON.stringify(entries.slice(-40))
      );
    }
  } catch {
    // ignore
  }
}

export function saveInsightChat(
  account: string,
  companyId: string,
  context: InsightChatContext,
  title: string,
  entries: ChatLogEntry[] = [],
): string {
  const id = `ins_thread_${companyId}_${context.eventId}_${context.role}`;
  const threads = loadChatThreads(account);
  const existing = threads.find((thread) => thread.id === id);
  if (!existing || entries.length) {
    const now = isoNow();
    saveChatThreads([{
      id,
      companyId,
      title: existing?.title || short(title, 72),
      customTitle: true,
      folderId: existing?.folderId,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      context,
      entries: [...(existing?.entries || []), ...entries],
    }, ...threads.filter((thread) => thread.id !== id)], account);
  }
  return id;
}
