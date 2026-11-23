import React, { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { DemoUsersResponse } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import { getDemoGlobePoints, GlobeCanvas } from "../Widgets/SignalGlobe";

export const LoginModal: React.FC<{ onSuccess: () => void }> = ({
  onSuccess,
}) => {
  const setToken = useAppStore((s) => s.setToken);
  const setRole = useAppStore((s) => s.setRole);
  const [data, setData] = useState<DemoUsersResponse | null>(null);
  const [login, setLogin] = useState("ivanov");
  const [password, setPassword] = useState("alfa");
  const [selectedRole, setSelectedRole] = useState("cfo");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<DemoUsersResponse>("/api/v2/demo-users")
      .then((d) => {
        setData(d);
        if (d.items?.[0]) {
          setLogin(d.items[0].login);
          setSelectedRole(d.items[0].role);
        }
        if (d.password_hint) {
          setPassword(d.password_hint);
        }
      })
      .catch((e) => setError(e.message));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const r = await api<{ token: string }>("/api/v2/login", {
        method: "POST",
        body: { login, password },
      });
      try {
        localStorage.removeItem("qleap.company");
      } catch {
        // ignore
      }
      setRole(selectedRole);
      setToken(r.token);
      onSuccess();
    } catch (err) {
      setError((err as Error).message || "Ошибка входа");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login" id="login">
      <div className="login__art">
        <div className="login__brand">
          <span className="alfa-logo__mark">A</span> Альфа-Бизнес
        </div>
        <GlobeCanvas points={getDemoGlobePoints()} size={480} forceDark />
        <p className="login__tag">
          Бизнес-радар: новости и аналитика Альфа-Банка — через профиль вашей
          компании.
        </p>
      </div>

      <div className="login__card">
        <h1>Вход в интернет-банк</h1>
        <p className="small muted">
          Демо-учётки: выберите пользователя — у каждого свои компании и роль.
          Пароль для всех: <b>{data?.password_hint || "alfa"}</b>.
        </p>

        {data?.items && (
          <div className="login__users">
            {data.items.map((u) => (
              <button
                key={u.login}
                type="button"
                className={`login__user ${login === u.login ? "is-on" : ""}`}
                onClick={() => {
                  setLogin(u.login);
                  setSelectedRole(u.role);
                }}
              >
                <span className="user-pill__ava">{u.initials}</span>
                <span>
                  <b>{u.name}</b>
                  <small>
                    {u.role_label} · {u.companies.slice(0, 3).join(", ")}
                    {u.companies.length > 3
                      ? ` и ещё ${u.companies.length - 3}`
                      : ""}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}

        <form className="login__form" onSubmit={handleSubmit}>
          <label>
            Логин
            <input
              className="alfa-input"
              autoComplete="username"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
            />
          </label>
          <label>
            Пароль
            <input
              className="alfa-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label>
            Роль
            <select
              className="alfa-input"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
            >
              {Object.entries(
                data?.roles || {
                  cfo: "Финансовый директор",
                  ceo: "Генеральный директор",
                  treasurer: "Казначей",
                  accountant: "Главный бухгалтер",
                  owner: "Собственник бизнеса",
                }
              ).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>

          {error && (
            <div className="login__err small" role="alert">
              {error}
            </div>
          )}

          <button className="btn" type="submit" disabled={loading}>
            {loading ? "Вход…" : "Войти"}
          </button>
        </form>
      </div>
    </div>
  );
};
