import type { ButtonHTMLAttributes } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "text";
  compact?: boolean;
}

export function Button({ variant = "primary", compact, type = "button", className, ...props }: ButtonProps) {
  const classes = [
    "btn",
    variant === "secondary" && "btn--ghost",
    variant === "text" && "btn--text",
    compact && "btn--small",
    className,
  ].filter(Boolean).join(" ");
  return <button {...props} type={type} className={classes} />;
}
