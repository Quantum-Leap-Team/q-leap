import { FolderPlus, MessageSquarePlus, Plus } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ChatBox } from "../features/chat/ChatBox";
import { ChatLibrary } from "../features/chat/ChatLibrary";
import { useChatWorkspace } from "../features/chat/useChatWorkspace";

export function ChatPage() {
  const [params] = useSearchParams();
  const { activeThread, activeFolder, handleChangeThreadCompany, handleDeleteThread, startRenameThread, refreshAll, handleNewChat, setCreatingFolder, library } = useChatWorkspace(params.get("thread"));

  return (
    <div className="chats">
      <ChatLibrary library={library} />

      <div className="chat chat--page" id="chatPage">
        {activeThread ? (
          <ChatBox
            isPage
            threadId={activeThread.id}
            insightId={activeThread.context?.insightId}
            threadTitle={activeThread.title || "Новый чат"}
            threadFolderName={activeFolder?.name}
            threadCompanyId={activeThread.companyId}
            onChangeCompany={activeThread.context ? undefined : handleChangeThreadCompany}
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
}
