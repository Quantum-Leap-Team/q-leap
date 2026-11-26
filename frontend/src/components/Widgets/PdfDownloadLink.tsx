import React, { useRef, useState } from "react";
import { downloadPdf } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";

type Props = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "onClick" | "download" | "href"> & {
  href: string;
};

export const PdfDownloadLink: React.FC<Props> = ({ href, children, ...props }) => {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const showToast = useAppStore((s) => s.showToast);

  const onClick = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await downloadPdf(href);
    } catch (error) {
      showToast(`Не удалось скачать PDF: ${(error as Error).message}`, true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <a {...props} href={href} onClick={onClick} aria-busy={busy} aria-disabled={busy}>
      {children}
    </a>
  );
};
