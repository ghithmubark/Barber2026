export type Action = "view" | "add" | "edit" | "delete";
export type Permissions = Record<Action, boolean>;

export interface UserLike {
  id: string;
  username: string;
  full_name: string;
  role: string;
  barber_code?: string | null;
  company_code?: string;
  company_name?: string | null;
  must_change_password?: boolean;
  permissions?: Partial<Permissions> | null;
  is_active?: boolean;
  totp_enabled?: boolean;
}

const ROLE_DEFAULTS: Record<string, Permissions> = {
  admin: { view: true, add: true, edit: true, delete: true },
  supervisor: { view: true, add: true, edit: true, delete: false },
  viewer: { view: true, add: false, edit: false, delete: false },
  barber: { view: false, add: false, edit: false, delete: false },
};

export function effectivePermissions(user: UserLike | null | undefined): Permissions {
  if (!user) return { view: false, add: false, edit: false, delete: false };
  const base = ROLE_DEFAULTS[user.role] || ROLE_DEFAULTS.barber;
  if (user.role === "admin") return { ...base };
  const result = { ...base };
  for (const action of Object.keys(result) as Action[]) {
    const custom = user.permissions?.[action];
    if (typeof custom === "boolean") result[action] = custom;
  }
  return result;
}

export function canDo(user: UserLike | null | undefined, action: Action): boolean {
  return effectivePermissions(user)[action];
}
