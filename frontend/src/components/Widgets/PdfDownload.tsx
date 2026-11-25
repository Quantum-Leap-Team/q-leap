import React, { useState } from "react";
import { downloadPdf, track } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";

export const PdfDownload: React.FC<React.PropsWithChildren<{
  path: string;
  className?: string;
}>> = ({ path, className, children }) => {
  const [busy, setBusy] = useState(false);
  const showToast = useAppStore((s) => s.showToast);
  const download = async () => {
    setBusy(true);
    try {
      await downloadPdf(path);
      track("pdf");
    } catch (error) {
      showToast((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={className} onClick={download} disabled={busy}>
      {busy ? "Загрузка PDF…" : children}
    </button>
  );
};
