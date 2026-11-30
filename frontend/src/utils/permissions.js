/**
 * Granular Admin Module & Action Permission Matrix + Helpers.
 * super_admin always has unrestricted access to every module and action.
 */

export const ADMIN_PERMISSION_MODULES = [
  { key: 'dashboard', label: 'Dashboard', actions: ['view'] },
  { key: 'complaints', label: 'Complaint Management', actions: ['view', 'edit', 'assign', 'approve_reject'] },
  { key: 'citizens', label: 'Citizen Management', actions: ['view', 'edit'] },
  { key: 'workers', label: 'Worker Management', actions: ['view', 'create', 'edit'] },
  { key: 'departments', label: 'Department Management', actions: ['view', 'create', 'edit'] },
  { key: 'department_accounts', label: 'Department Accounts', actions: ['view', 'create', 'edit'] },
  { key: 'category_mapping', label: 'Category Mapping', actions: ['view', 'edit'] },
  { key: 'analytics', label: 'Analytics & Reports', actions: ['view', 'export'] },
  { key: 'historical_ai', label: 'Historical Archive & AI', actions: ['view', 'export'] },
  { key: 'model_governance', label: 'Model Governance', actions: ['view'] },
  { key: 'security_audit', label: 'Security & Audit Logs', actions: ['view'] },
  { key: 'admin_accounts', label: 'Admin Account Management', actions: ['view', 'edit'] },
];

export const ALL_GRANULAR_PERMISSIONS = ADMIN_PERMISSION_MODULES.flatMap((m) =>
  m.actions.map((a) => `${m.key}:${a}`)
);

export const TAB_PERMISSION_MAP = {
  admin_dashboard: { module: 'complaints', action: 'view' },
  admin_overview: { module: 'dashboard', action: 'view' },
  user_access_management: { module: 'citizens', action: 'view' },
  department_management: { module: 'departments', action: 'view' },
  department_accounts: { module: 'department_accounts', action: 'view' },
  admin_security: { module: 'admin_accounts', action: 'view' },
  admin_rewards: { module: 'citizens', action: 'edit' },
  operational_analytics: { module: 'analytics', action: 'view' },
  predict: { module: 'historical_ai', action: 'view' },
  historical_complaints: { module: 'historical_ai', action: 'view' },
  historical_analytics: { module: 'historical_ai', action: 'view' },
  overview: { module: 'historical_ai', action: 'view' },
  'model-info': { module: 'model_governance', action: 'view' },
};

export function getUserPermissions(user) {
  if (!user) return [];
  if (user.role === 'super_admin') return ['*'];
  if (Array.isArray(user.permissions)) return user.permissions;
  if (typeof user.admin_permissions === 'string' && user.admin_permissions.trim()) {
    try {
      const parsed = JSON.parse(user.admin_permissions);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function hasAdminPermission(user, module, action = 'view') {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'admin') return false;
  const perms = getUserPermissions(user);
  return perms.includes('*') || perms.includes(module) || perms.includes(`${module}:${action}`);
}

export function canAccessAdminTab(user, tabId) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'admin') return false;
  const rule = TAB_PERMISSION_MAP[tabId];
  if (!rule) return true;
  return hasAdminPermission(user, rule.module, rule.action);
}
