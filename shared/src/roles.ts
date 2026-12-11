export const ROLES = ['owner', 'admin', 'manager', 'staff', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'org:read',
  'org:update',
  'org:billing',
  'users:read',
  'users:invite',
  'users:manage',
  'audit:read',
  'locations:read',
  'locations:write',
  'products:read',
  'products:write',
  'products:import',
  'stock:read',
  'stock:receive',
  'stock:issue',
  'stock:transfer',
  'stock:adjust',
  'stock:reserve',
  'stock:count',
  'stock:negative_override',
  'suppliers:read',
  'suppliers:write',
  'purchases:read',
  'purchases:write',
  'purchases:receive',
  'sales:read',
  'sales:write',
  'sales:return',
  'sales:import',
  'alerts:read',
  'alerts:manage',
  'reports:read',
  'reports:export',
  'ai:read',
  'ai:decide',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  staff: 'Staff',
  viewer: 'Viewer',
};

const VIEWER_PERMISSIONS: Permission[] = [
  'org:read',
  'locations:read',
  'products:read',
  'stock:read',
  'suppliers:read',
  'purchases:read',
  'sales:read',
  'alerts:read',
  'reports:read',
  'ai:read',
];

const STAFF_PERMISSIONS: Permission[] = [
  ...VIEWER_PERMISSIONS,
  'stock:receive',
  'stock:issue',
  'stock:transfer',
  'stock:reserve',
  'stock:count',
  'purchases:receive',
  'sales:write',
  'sales:return',
  'alerts:manage',
];

const MANAGER_PERMISSIONS: Permission[] = [
  ...STAFF_PERMISSIONS,
  'users:read',
  'audit:read',
  'locations:write',
  'products:write',
  'products:import',
  'stock:adjust',
  'suppliers:write',
  'purchases:write',
  'sales:import',
  'reports:export',
  'ai:decide',
];

const ADMIN_PERMISSIONS: Permission[] = [
  ...MANAGER_PERMISSIONS,
  'org:update',
  'org:billing',
  'users:invite',
  'users:manage',
  'stock:negative_override',
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  viewer: new Set(VIEWER_PERMISSIONS),
  staff: new Set(STAFF_PERMISSIONS),
  manager: new Set(MANAGER_PERMISSIONS),
  admin: new Set(ADMIN_PERMISSIONS),
  owner: new Set(PERMISSIONS),
};

export function hasPermission(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function hasAnyPermission(role: Role | undefined | null, permissions: Permission[]): boolean {
  return permissions.some((p) => hasPermission(role, p));
}

