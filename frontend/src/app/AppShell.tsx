import { useAppStore } from "../store/useAppStore";
import { LoginModal } from "../components/Modals/LoginModal";
import { GlobalDrawer } from "../components/Modals/GlobalDrawer";
import { AppRoutes } from "./AppRoutes";
import { useBootstrapSession } from "./useBootstrapSession";
import { useApplicationEffects } from "./useApplicationEffects";
import { FloatingChat } from "../features/chat/FloatingChat";
import { ServiceTourOverlay } from "../components/Modals/ServiceTourOverlay";
import { ToastBanner } from "../components/Modals/ToastBanner";

export function AppShell() {
  const { token, booting, bootError, bootstrapSession } = useBootstrapSession();
  const me = useAppStore((s) => s.me);
  useApplicationEffects();

  if (bootError) {
    return (
      <div style={{ padding: 40, maxWidth: 640, margin: "0 auto" }}>
        <div className="state state--error" role="alert">
          <h3>Не удалось загрузить данные</h3>
          <p>Сервис недоступен: {bootError}. Проверьте, что backend запущен.</p>
          <button className="btn" type="button" onClick={() => bootstrapSession()}>
            Повторить
          </button>
        </div>
      </div>
    );
  }

  if (!token) {
    return <LoginModal onSuccess={() => bootstrapSession()} />;
  }

  if (booting || !me) {
    return (
      <div style={{ padding: 40 }}>
        <div className="skeleton-row skeleton-row--s" />
        <div className="skeleton-row skeleton-row--l" />
        <div className="skeleton-row" />
      </div>
    );
  }

  return (
    <>
      <AppRoutes />
      <FloatingChat />
      <GlobalDrawer />
      <ServiceTourOverlay />
      <ToastBanner />
    </>
  );
}
