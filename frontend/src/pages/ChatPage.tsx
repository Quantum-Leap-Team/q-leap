import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { UserCompanyBrief } from "../types/api";
import { short } from "../utils/format";
import { useAppStore } from "../store/useAppStore";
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
} from "../utils/chatStorage";
import { ChatBox } from "../components/Modals/FloatingChatAndTour";

export const ChatPage: React.FC = () => {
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
      if (prev && t.some((x) => x.id === prev)) return prev;
      return t[0]?.id || "";
    });
  }, []);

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
      } ${t.entries.map((e) => e.text || "").join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [threads, q, companyMap]);

  const folderIdSet = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const unfiledThreads = useMemo(
    () =>
      visibleThreads.filter((t) => !t.folderId || !folderIdSet.has(t.folderId)),
    [visibleThreads, folderIdSet]
  );

  const handleNewChat = (folderId = "", bindCompanyId = "") => {
    const targetFolder = folderId
      ? folders.find((f) => f.id === folderId)
      : undefined;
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

  const renderThreadRow = (t: ChatThread) => {
    const isActive = t.id === activeThreadId;
    const isEditing = editingThreadId === t.id;
    const menuOpen = menuThreadId === t.id;
    const comp = t.companyId ? companyMap[t.companyId] : undefined;
    const compName = t.companyId
      ? comp?.demo_label || t.companyId
      : "";

    return (
      <div
        key={t.id}
        className={`csb__row ${isActive ? "is-on" : ""}`}
        draggable={!isEditing}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/qleap-thread", t.id);
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        {isEditing ? (
          <form
            className="chats__edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              commitRenameThread();
            }}
          >
            <input
              ref={threadEditRef}
              className="alfa-input chats__edit-input"
              type="text"
              maxLength={80}
              value={editingThreadTitle}
              aria-label="Название чата"
              onChange={(e) => setEditingThreadTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditingThreadId(null);
              }}
              onBlur={commitRenameThread}
            />
            <button
              type="submit"
              className="chats__act-btn"
              title="Сохранить"
              aria-label="Сохранить"
              onMouseDown={(e) => e.preventDefault()}
            >
              <Check size={14} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              className="csb__item"
              onClick={() => setActiveThreadId(t.id)}
              onDoubleClick={() => startRenameThread(t)}
            >
              <MessageSquare
                size={14}
                className="csb__item-ico"
                aria-hidden="true"
              />
              <span className="csb__item-body">
                <span className="csb__item-title">
                  {t.title || "Новый чат"}
                </span>
                {compName && (
                  <span className="csb__item-sub">{short(compName, 26)}</span>
                )}
              </span>
            </button>

            <div className="csb__menu-wrap">
              <button
                type="button"
                className={`csb__more ${menuOpen ? "is-open" : ""}`}
                title="Действия с чатом"
                aria-label="Действия с чатом"
                aria-expanded={menuOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuThreadId(menuOpen ? null : t.id);
                }}
              >
                <MoreHorizontal size={15} aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  className="cmenu"
                  role="menu"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="cmenu__item"
                    role="menuitem"
                    onClick={() => startRenameThread(t)}
                  >
                    <Pencil size={14} aria-hidden="true" /> Переименовать
                  </button>

                  {folders.length > 0 && (
                    <>
                      <div className="cmenu__sec">Переместить в папку</div>
                      {folders.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`cmenu__item ${
                            t.folderId === f.id ? "is-on" : ""
                          }`}
                          role="menuitem"
                          onClick={() => handleMoveToFolder(t.id, f.id)}
                        >
                          <FolderInput size={14} aria-hidden="true" />
                          <span>{short(f.name, 22)}</span>
                          {t.folderId === f.id && (
                            <Check size={13} style={{ marginLeft: "auto" }} />
                          )}
                        </button>
                      ))}
                      {t.folderId && (
                        <button
                          type="button"
                          className="cmenu__item"
                          role="menuitem"
                          onClick={() => handleMoveToFolder(t.id, "")}
                        >
                          <X size={14} aria-hidden="true" /> Убрать из папки
                        </button>
                      )}
                    </>
                  )}

                  <div className="cmenu__sep" />
                  <button
                    type="button"
                    className="cmenu__item cmenu__item--danger"
                    role="menuitem"
                    onClick={() => handleDeleteThread(t.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" /> Удалить
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="chats">
      <aside className="chats__list csb" aria-label="Чаты и папки">
        <div className="csb__top">
          <button
            type="button"
            className="btn btn--small csb__new"
            onClick={() => handleNewChat("")}
          >
            <Plus size={15} aria-hidden="true" /> Новый чат
          </button>
          <button
            type="button"
            className={`csb__fld-btn ${creatingFolder ? "is-on" : ""}`}
            title="Создать папку"
            aria-label="Создать папку"
            aria-expanded={creatingFolder}
            onClick={() => setCreatingFolder((v) => !v)}
          >
            <FolderPlus size={17} aria-hidden="true" />
          </button>
        </div>

        {creatingFolder && (
          <form className="csb__newfolder" onSubmit={handleCreateFolder}>
            <input
              ref={newFolderInputRef}
              type="text"
              className="alfa-input csb__nf-input"
              maxLength={50}
              placeholder="Название папки, напр. Китай"
              aria-label="Название папки"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setCreatingFolder(false);
              }}
            />
            <select
              className="alfa-input csb__nf-select"
              aria-label="Компания по умолчанию для папки"
              value={newFolderCompany}
              onChange={(e) => setNewFolderCompany(e.target.value)}
            >
              <option value="">Без привязки к компании</option>
              {(me?.companies || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.demo_label ? `${c.demo_label} (${c.id})` : c.id}
                </option>
              ))}
            </select>
            <div className="csb__nf-btns">
              <button
                type="submit"
                className="btn btn--small"
                disabled={!newFolderName.trim()}
              >
                Создать папку
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                onClick={() => {
                  setCreatingFolder(false);
                  setNewFolderName("");
                  setNewFolderCompany("");
                }}
              >
                Отмена
              </button>
            </div>
          </form>
        )}

        {(threads.length >= 2 || folders.length >= 1) && (
          <div className="csb__search">
            <Search size={14} className="csb__search-ico" aria-hidden="true" />
            <input
              type="text"
              className="csb__search-input"
              placeholder="Поиск чатов…"
              aria-label="Поиск по чатам"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
            {searchQ && (
              <button
                type="button"
                className="csb__search-clr"
                aria-label="Очистить поиск"
                onClick={() => setSearchQ("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <div className="chats__items">
          {/* Папки пользователя */}
          {folders.length > 0 && (
            <div className="csb__section">
              <div className="csb__sec-lbl">Папки</div>
              {folders.map((f) => {
                const items = visibleThreads.filter((t) => t.folderId === f.id);
                const isCollapsed = Boolean(collapsed[f.id]);
                const isEditingF = editingFolderId === f.id;
                const fComp = f.companyId ? companyMap[f.companyId] : undefined;
                const isDropOver = dragOverTarget === f.id;

                return (
                  <div
                    key={f.id}
                    className={`cfolder ${isDropOver ? "is-drop" : ""}`}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes("text/qleap-thread")) {
                        e.preventDefault();
                        setDragOverTarget(f.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverTarget === f.id) setDragOverTarget(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverTarget(null);
                      const tid = e.dataTransfer.getData("text/qleap-thread");
                      if (tid) handleMoveToFolder(tid, f.id);
                    }}
                  >
                    <div className="cfolder__head">
                      {isEditingF ? (
                        <form
                          className="chats__edit-form"
                          style={{ padding: "2px 0" }}
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRenameFolder();
                          }}
                        >
                          <input
                            ref={folderEditRef}
                            className="alfa-input chats__edit-input"
                            type="text"
                            maxLength={50}
                            value={editingFolderName}
                            aria-label="Название папки"
                            onChange={(e) =>
                              setEditingFolderName(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setEditingFolderId(null);
                            }}
                            onBlur={commitRenameFolder}
                          />
                          <button
                            type="submit"
                            className="chats__act-btn"
                            onMouseDown={(e) => e.preventDefault()}
                          >
                            <Check size={14} aria-hidden="true" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="cfolder__toggle"
                            aria-expanded={!isCollapsed}
                            onClick={() =>
                              setCollapsed((prev) => ({
                                ...prev,
                                [f.id]: !prev[f.id],
                              }))
                            }
                            onDoubleClick={() => startRenameFolder(f)}
                          >
                            {isCollapsed ? (
                              <ChevronRight size={14} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={14} aria-hidden="true" />
                            )}
                            {isCollapsed ? (
                              <Folder size={14} aria-hidden="true" />
                            ) : (
                              <FolderOpen size={14} aria-hidden="true" />
                            )}
                            <span className="cfolder__name">{f.name}</span>
                            <span className="cfolder__cnt">{items.length}</span>
                          </button>
                          <div className="cfolder__acts">
                            <button
                              type="button"
                              className="chats__act-btn"
                              title={`Новый чат в «${f.name}»`}
                              aria-label={`Новый чат в «${f.name}»`}
                              onClick={() => handleNewChat(f.id)}
                            >
                              <Plus size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="chats__act-btn"
                              title="Переименовать папку"
                              aria-label="Переименовать папку"
                              onClick={() => startRenameFolder(f)}
                            >
                              <Pencil size={12} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="chats__del"
                              title="Удалить папку"
                              aria-label="Удалить папку"
                              onClick={() => handleDeleteFolder(f)}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {fComp && !isCollapsed && (
                      <div className="cfolder__comp">
                        <Building2 size={11} aria-hidden="true" />
                        <span>{short(fComp.demo_label || fComp.id, 28)}</span>
                      </div>
                    )}

                    {!isCollapsed && (
                      <div className="cfolder__body">
                        {items.length > 0 ? (
                          items.map(renderThreadRow)
                        ) : (
                          <div className="cfolder__empty">
                            Перетащите чат сюда или нажмите +
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Чаты без папки */}
          <div
            className={`csb__section ${
              dragOverTarget === "__root__" ? "is-drop" : ""
            }`}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("text/qleap-thread")) {
                e.preventDefault();
                setDragOverTarget("__root__");
              }
            }}
            onDragLeave={() => {
              if (dragOverTarget === "__root__") setDragOverTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverTarget(null);
              const tid = e.dataTransfer.getData("text/qleap-thread");
              if (tid) handleMoveToFolder(tid, "");
            }}
          >
            {folders.length > 0 && unfiledThreads.length > 0 && (
              <div className="csb__sec-lbl">Чаты</div>
            )}
            {unfiledThreads.length > 0 ? (
              unfiledThreads.map(renderThreadRow)
            ) : folders.length === 0 ? (
              <div className="chats__empty">
                <p className="small muted">
                  {q
                    ? "Ничего не найдено"
                    : "Чатов пока нет. Создайте чат или папку сверху."}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      <div className="chat chat--page" id="chatPage">
        {activeThread ? (
          <ChatBox
            isPage
            threadId={activeThread.id}
            threadTitle={activeThread.title || "Новый чат"}
            threadFolderName={activeFolder?.name}
            threadCompanyId={activeThread.companyId}
            onChangeCompany={handleChangeThreadCompany}
            onRenameChat={() => startRenameThread(activeThread)}
            onDeleteChat={() => handleDeleteThread(activeThread.id)}
            onLogUpdate={refreshAll}
          />
        ) : (
          <div className="chat__empty-pane">
            <div className="chat__empty-ico" aria-hidden="true">
              <MessageSquarePlus size={26} />
            </div>
            <h2>Рабочее пространство чатов</h2>
            <p className="muted">
              Создавайте чаты по любым вопросам, раскладывайте их по папкам
              (перетаскиванием или через меню) и привязывайте нужную компанию
              прямо внутри диалога.
            </p>
            <div className="chat__empty-btns">
              <button
                type="button"
                className="btn"
                onClick={() => handleNewChat("")}
              >
                <Plus size={16} aria-hidden="true" /> Новый чат
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setCreatingFolder(true)}
              >
                <FolderPlus size={16} aria-hidden="true" /> Создать папку
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
