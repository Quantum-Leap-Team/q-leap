import React, { useEffect, useMemo, useRef, useState } from "react";
import type { UserCompanyBrief } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import {
  type ChatFolder,
  type ChatThread,
  createChatFolder,
  createChatThread,
  deleteChatFolder,
  deleteChatThread,
  loadChatFolders,
  loadChatThreads,
  moveChatThreadToFolder,
  renameChatFolder,
  renameChatThread,
  updateChatThreadCompany,
} from "../../utils/chatStorage";

export function useChatWorkspace(requestedThread: string | null) {
  const me = useAppStore((s) => s.me);
  const showToast = useAppStore((s) => s.showToast);

  const [folders, setFolders] = useState<ChatFolder[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [searchQ, setSearchQ] = useState<string>("");

  // Create folder form state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderCompany, setNewFolderCompany] = useState("");

  // Folder expand/collapse & drag-over state
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  // Inline rename for thread or folder
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingThreadTitle, setEditingThreadTitle] = useState("");
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");

  // Per-thread overflow menu (Rename / Move to folder / Delete)
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null);

  const threadEditRef = useRef<HTMLInputElement | null>(null);
  const folderEditRef = useRef<HTMLInputElement | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  const companyMap = useMemo(() => {
    const map: Record<string, UserCompanyBrief> = {};
    for (const c of me?.companies || []) {
      map[c.id] = c;
    }
    return map;
  }, [me]);

  const refreshAll = () => {
    const f = loadChatFolders();
    const t = [...loadChatThreads()].sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
    setFolders(f);
    setThreads(t);
    return { folders: f, threads: t };
  };

  useEffect(() => {
    const { threads: t } = refreshAll();
    setActiveThreadId((prev) => {
      if (requestedThread && t.some((x) => x.id === requestedThread)) return requestedThread;
      if (prev && t.some((x) => x.id === prev)) return prev;
      return t[0]?.id || "";
    });
  }, [requestedThread]);

  useEffect(() => {
    if (editingThreadId && threadEditRef.current) {
      threadEditRef.current.focus();
      threadEditRef.current.select();
    }
  }, [editingThreadId]);

  useEffect(() => {
    if (editingFolderId && folderEditRef.current) {
      folderEditRef.current.focus();
      folderEditRef.current.select();
    }
  }, [editingFolderId]);

  useEffect(() => {
    if (creatingFolder && newFolderInputRef.current) {
      newFolderInputRef.current.focus();
    }
  }, [creatingFolder]);

  // Close thread menu on outside click / Escape
  useEffect(() => {
    if (!menuThreadId) return;
    const onDoc = () => setMenuThreadId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuThreadId(null);
    };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuThreadId]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || null,
    [threads, activeThreadId]
  );

  const activeFolder = useMemo(
    () =>
      activeThread?.folderId
        ? folders.find((f) => f.id === activeThread.folderId) || null
        : null,
    [activeThread, folders]
  );

  const q = searchQ.trim().toLowerCase();
  const visibleThreads = useMemo(() => {
    if (!q) return threads;
    return threads.filter((t) => {
      const comp = t.companyId ? companyMap[t.companyId] : undefined;
      const hay = `${t.title || ""} ${t.companyId || ""} ${
        comp?.demo_label || ""
      } ${t.entries.map((e) => e.text || e.r?.answer || "").join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [threads, q, companyMap]);

  const folderIdSet = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const unfiledThreads = useMemo(
    () => visibleThreads.filter((t) => !t.folderId || !folderIdSet.has(t.folderId)),
    [visibleThreads, folderIdSet]
  );

  const handleNewChat = (folderId = "", bindCompanyId = "") => {
    const targetFolder = folderId ? folders.find((f) => f.id === folderId) : undefined;
    const cid = bindCompanyId || targetFolder?.companyId || "";
    const fresh = createChatThread(cid, folderId);
    refreshAll();
    setActiveThreadId(fresh.id);
    if (folderId && collapsed[folderId]) {
      setCollapsed((prev) => ({ ...prev, [folderId]: false }));
    }
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    createChatFolder(name, newFolderCompany);
    refreshAll();
    setNewFolderName("");
    setNewFolderCompany("");
    setCreatingFolder(false);
    showToast(`Папка «${name}» создана`);
  };

  const startRenameThread = (t: ChatThread) => {
    setMenuThreadId(null);
    setEditingThreadId(t.id);
    setEditingThreadTitle(t.title || "Новый чат");
  };

  const commitRenameThread = () => {
    if (!editingThreadId) return;
    renameChatThread(editingThreadId, editingThreadTitle);
    refreshAll();
    setEditingThreadId(null);
  };

  const startRenameFolder = (f: ChatFolder) => {
    setEditingFolderId(f.id);
    setEditingFolderName(f.name);
  };

  const commitRenameFolder = () => {
    if (!editingFolderId) return;
    renameChatFolder(editingFolderId, editingFolderName);
    refreshAll();
    setEditingFolderId(null);
  };

  const handleDeleteFolder = (f: ChatFolder) => {
    deleteChatFolder(f.id);
    refreshAll();
    showToast(`Папка «${f.name}» удалена (чаты сохранены)`);
  };

  const handleMoveToFolder = (threadId: string, targetFolderId: string) => {
    const folder = targetFolderId
      ? folders.find((f) => f.id === targetFolderId)
      : undefined;
    moveChatThreadToFolder(threadId, targetFolderId, folder?.companyId);
    refreshAll();
    setMenuThreadId(null);
    if (folder) {
      if (collapsed[folder.id]) {
        setCollapsed((prev) => ({ ...prev, [folder.id]: false }));
      }
      showToast(`Перемещено в «${folder.name}»`);
    } else {
      showToast("Чат вынесен из папки");
    }
  };

  const handleChangeThreadCompany = (nextCompanyId: string) => {
    if (!activeThreadId) return;
    updateChatThreadCompany(activeThreadId, nextCompanyId);
    refreshAll();
    if (nextCompanyId) {
      const comp = companyMap[nextCompanyId];
      showToast(`Контекст компании: ${comp?.demo_label || nextCompanyId}`);
    } else {
      showToast("Привязка компании снята");
    }
  };

  const handleDeleteThread = (targetId: string) => {
    if (!targetId) return;
    setMenuThreadId(null);
    if (editingThreadId === targetId) setEditingThreadId(null);
    const remaining = deleteChatThread(targetId).sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
    setThreads(remaining);
    if (activeThreadId === targetId) {
      setActiveThreadId(remaining[0]?.id || "");
    }
    showToast("Чат удалён");
  };

  return {
    activeThread,
    activeFolder,
    handleChangeThreadCompany,
    handleDeleteThread,
    startRenameThread,
    refreshAll,
    handleNewChat,
    setCreatingFolder,
    library: {
      threads: {
        activeThreadId,
        setActiveThreadId,
        threads,
        handleNewChat,
        companyMap,
        visibleThreads,
        unfiledThreads,
        handleMoveToFolder,
        handleDeleteThread,
      },
      folders: {
        me,
        folders,
        dragOverTarget,
        setDragOverTarget,
        collapsed,
        setCollapsed,
        handleDeleteFolder,
      },
      createFolder: {
        creatingFolder,
        setCreatingFolder,
        handleCreateFolder,
        newFolderInputRef,
        newFolderName,
        setNewFolderName,
        newFolderCompany,
        setNewFolderCompany,
      },
      editFolder: {
        editingFolderId,
        setEditingFolderId,
        editingFolderName,
        setEditingFolderName,
        folderEditRef,
        commitRenameFolder,
        startRenameFolder,
      },
      editThread: {
        editingThreadId,
        setEditingThreadId,
        editingThreadTitle,
        setEditingThreadTitle,
        threadEditRef,
        commitRenameThread,
        startRenameThread,
        menuThreadId,
        setMenuThreadId,
      },
      search: { searchQ, setSearchQ, q },
    },
  };
}
