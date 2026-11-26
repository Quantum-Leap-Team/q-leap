import React, { useEffect } from "react";
import { useAppStore } from "../../store/useAppStore";

// ---------------------------------------------------------------- Toast Banner
export const ToastBanner: React.FC = () => {
  const toast = useAppStore((s) => s.toast);
  const hideToast = useAppStore((s) => s.hideToast);
  const readNote = useAppStore((s) => s.readNote);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => hideToast(), toast.action ? 15000 : 3200);
    return () => clearTimeout(t);
  }, [toast, hideToast]);

  if (!toast) return <div id="toast" className="toast" role="status" />;

  return (
    <div
      id="toast"
      className={`toast is-on${toast.isError ? " toast--err" : ""}${
        toast.action ? " toast--act" : ""
      }`}
      role="status"
      aria-live="polite"
    >
      <span>{toast.message}</span>
      {toast.action && (
        <a
          href={toast.action.href || "#/radar"}
          className="toast__act"
          onClick={(e) => {
            if (toast.action?.onClick) {
              e.preventDefault();
              toast.action.onClick();
            } else if (toast.action?.href) {
              readNote(toast.action.href);
            }
            hideToast();
          }}
        >
          {toast.action.label}
        </a>
      )}
    </div>
  );
};
