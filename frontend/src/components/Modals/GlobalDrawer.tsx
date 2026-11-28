import { NotificationsPopover } from "./drawers/NotificationsDrawer";
import { CompanyInfoDrawer } from "./drawers/CompanyInfoDrawer";
import { UserDrawer } from "./drawers/UserDrawer";
import { StoryDrawer } from "./drawers/StoryDrawer";
import { EvidenceDrawer } from "./drawers/EvidenceDrawer";
import { fetchTasksAndRequests } from "../../api/tasks";
import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api } from "../../api/client";
import type { BankRequestRecord } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import { ProfileRefineDrawerContent } from "./drawers/ProfileRefineDrawerContent";
import { DeliveryDrawerContent } from "./drawers/DeliveryDrawerContent";
import { ScenarioDrawerContent } from "./drawers/ScenarioDrawerContent";
import { CounterpartyDrawerContent } from "./drawers/CounterpartyDrawerContent";

const REQ_KIND_LABELS: Record<string, string> = {
  manager: "Обсудить с менеджером",
  callback: "Заказать обратный звонок",
  application: "Оставить заявку",
};

export const GlobalDrawer: React.FC = () => {
  const queryClient = useQueryClient();
  const drawer = useAppStore((s) => s.drawer);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const me = useAppStore((s) => s.me);
  const role = useAppStore((s) => s.role);
  const roles = useAppStore((s) => s.roles);
  const readAllNotes = useAppStore((s) => s.readAllNotes);
  const showToast = useAppStore((s) => s.showToast);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);

  const [reqMessage, setReqMessage] = useState("");
  const [reqSubmitting, setReqSubmitting] = useState(false);

  useEffect(() => {
    if (drawer?.kind === "bank_request" && drawer.bankRequest) {
      setReqMessage(drawer.bankRequest.defaultMessage);
    }
    if (drawer?.kind === "notifications") {
      readAllNotes();
    }
  }, [drawer, readAllNotes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drawer) closeDrawer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, closeDrawer]);

  if (!drawer) return null;

  // Уведомления — компактный тёмный поповер внизу справа: без модального
  // фона, чтобы ленту можно было листать при открытом поповере
  if (drawer.kind === "notifications") {
    return <NotificationsPopover />;
  }

  const renderBankRequest = () => {
    const br = drawer.bankRequest;
    if (!br) return null;
    const comp = me?.companies?.find((c) => c.id === br.companyId);

    const handleSend = async () => {
      setReqSubmitting(true);
      try {
        const r = await api<{ request: BankRequestRecord }>(
          "/api/v2/requests",
          {
            method: "POST",
            body: {
              company_id: br.companyId,
              kind: br.kind,
              product: br.product || "",
              comment: reqMessage.trim(),
              event_id: br.eventId || null,
            },
          }
        );
        const { tasks, requests } = await fetchTasksAndRequests();
        setTasksAndRequests(tasks, requests);
        queryClient.invalidateQueries({ queryKey: ["tasks-requests"] });
        closeDrawer();
        showToast(
          `${r.request.title}: обращение ${r.request.ticket} принято`,
          false,
          { label: "Статус", href: "#/actions" }
        );
      } catch (e) {
        showToast(`Не удалось отправить: ${(e as Error).message}`, true);
      } finally {
        setReqSubmitting(false);
      }
    };

    return (
      <div>
        <div className="small muted">Обращение в Альфа-Банк</div>
        <h2 id="drawerTitle">
          {REQ_KIND_LABELS[br.kind] || br.kind}
          {br.product ? `: ${br.product}` : ""}
        </h2>
        <label className="small muted req-label" htmlFor="reqText">
          Сообщение менеджеру — заполнено по разбору, поправьте как удобно
        </label>
        <textarea
          id="reqText"
          className="alfa-input req-text"
          rows={5}
          maxLength={1000}
          placeholder="Удобное время, вопрос, сумма…"
          value={reqMessage}
          onChange={(e) => setReqMessage(e.target.value)}
        />
        <div className="req-prev">
          <div className="panel__title">Что увидит менеджер</div>
          <dl>
            <dt>Компания</dt>
            <dd>
              {br.companyId}
              {comp?.demo_label ? `, ${comp.demo_label}` : ""},{" "}
              {roles[role] || ""}
            </dd>
            <dt>Обращение</dt>
            <dd>
              {REQ_KIND_LABELS[br.kind] || br.kind}
              {br.product ? `, ${br.product}` : ""}
            </dd>
            {br.headline && (
              <>
                <dt>Событие</dt>
                <dd>{br.headline}</dd>
              </>
            )}
            <dt>Сообщение</dt>
            <dd>{reqMessage.trim() || "без комментария"}</dd>
          </dl>
        </div>
        <p className="small muted">
          В банке обращение уходит в CRM вашему персональному менеджеру; в демо
          сохраняется со статусом «принято». Статус — в «Моих действиях».
        </p>
        <div className="req-btns">
          <button
            className="btn btn--ghost"
            type="button"
            onClick={closeDrawer}
          >
            Отмена
          </button>
          <button
            className="btn"
            type="button"
            disabled={reqSubmitting}
            onClick={handleSend}
          >
            {reqSubmitting ? "Отправка…" : "Отправить"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      id="drawer"
      className="drawer is-open"
      aria-hidden="false"
      onClick={(e) => {
        if ((e.target as HTMLElement).id === "drawer") closeDrawer();
      }}
    >
      <div
        className="drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawerTitle"
      >
        <button
          className="drawer__close"
          id="drawerClose"
          type="button"
          aria-label="Закрыть"
          onClick={closeDrawer}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div id="drawerBody">
          {drawer.kind === "evidence" && <EvidenceDrawer drawer={drawer} />}
          {drawer.kind === "story" && <StoryDrawer drawer={drawer} />}
          {drawer.kind === "user" && <UserDrawer />}
          {drawer.kind === "company_info" && <CompanyInfoDrawer drawer={drawer} />}
          {drawer.kind === "bank_request" && renderBankRequest()}
          {drawer.kind === "scenario" && <ScenarioDrawerContent />}
          {drawer.kind === "profile_refine" && (
            <ProfileRefineDrawerContent
              companyId={drawer.profileCompanyId || useAppStore.getState().companyId}
            />
          )}
          {drawer.kind === "delivery" && <DeliveryDrawerContent />}
          {drawer.kind === "counterparty" && drawer.counterparty && (
            <CounterpartyDrawerContent
              companyId={drawer.counterparty.companyId}
              cpId={drawer.counterparty.cpId}
            />
          )}
        </div>
      </div>
    </aside>
  );
};
