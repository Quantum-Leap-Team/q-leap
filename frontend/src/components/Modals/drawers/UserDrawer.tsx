import { useAppStore } from "../../../store/useAppStore";

export function UserDrawer() {
  const me = useAppStore((state) => state.me);
  const roles = useAppStore((state) => state.roles);
  const role = useAppStore((state) => state.role);
  const logout = useAppStore((state) => state.logout);
  const closeDrawer = useAppStore((state) => state.closeDrawer);

  return (
    <div>
      <div className="small muted">Пользователь интернет-банка</div>
      <h2 id="drawerTitle">{me?.user?.name}</h2>
      <p>
        Роль: <b>{roles[role] || me?.role_label}</b>, компаний: {me?.companies?.length || 0}
      </p>
      <p className="small muted">{me?.auth}</p>
      <p style={{ marginTop: 16 }}>
        <button
          className="btn"
          type="button"
          onClick={() => {
            closeDrawer();
            logout();
          }}
        >
          Сменить пользователя
        </button>
      </p>
    </div>
  );
}
