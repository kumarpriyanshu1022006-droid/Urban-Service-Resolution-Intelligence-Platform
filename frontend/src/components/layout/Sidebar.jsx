import React from 'react';
import {
  FileText,
  PlusCircle,
  Search,
  Briefcase,
  ShieldCheck,
  Activity,
  BarChart3,
  FileSpreadsheet,
  Timer,
  Cpu,
  X,
  UserCheck,
  Award,
  Building2,
  Users,
  KeyRound,
  LayoutDashboard,
  Mail,
  Crown
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../i18n';
import { canAccessAdminTab } from '../../utils/permissions';

export default function Sidebar({
  activeTab,
  onSelectTab,
  apiHealth,
  isMobileOpen,
  onCloseMobile,
}) {
  const { user, isCitizen, isStaff, isDepartment, isAdmin, isSuperAdmin } = useAuth();
  const { t } = useLanguage();

  // Define Navigation Sections based on Role
  let operationalItems = [];
  if (isCitizen) {
    operationalItems = [
      { id: 'citizen_dashboard', label: t('nav.myComplaints'), icon: FileText },
      { id: 'submit_complaint', label: t('nav.submitComplaint'), icon: PlusCircle },
      { id: 'track', label: t('nav.trackComplaint'), icon: Search },
      { id: 'citizen_rewards', label: t('nav.civicRewards'), icon: Award },
    ];
  } else if (isStaff) {
    operationalItems = [
      { id: 'staff_workspace', label: t('nav.staffWorkspace'), icon: Briefcase },
      { id: 'track', label: t('nav.inspectComplaint'), icon: Search },
    ];
  } else if (isDepartment) {
    operationalItems = [
      { id: 'department_workspace', label: t('nav.departmentWorkspace'), icon: Building2 },
      { id: 'track', label: t('nav.inspectComplaint'), icon: Search },
    ];
  } else if (isSuperAdmin) {
    operationalItems = [
      { id: 'owner_dashboard', label: t('nav.ownerDashboard'), icon: Crown },
      { id: 'owner_admins', label: t('nav.ownerAdmins'), icon: ShieldCheck },
      { id: 'user_access_management', label: t('nav.userAccessManagement'), icon: Users },
      { id: 'department_management', label: t('nav.departmentManagement'), icon: Building2 },
      { id: 'department_accounts', label: t('nav.departmentAccounts'), icon: Mail },
      { id: 'owner_workers', label: t('nav.ownerWorkers'), icon: Briefcase },
      { id: 'admin_dashboard', label: t('nav.operationsConsole'), icon: LayoutDashboard },
      { id: 'owner_analytics', label: t('nav.ownerAnalytics'), icon: BarChart3 },
      { id: 'owner_security', label: t('nav.ownerSecurity'), icon: KeyRound },
      { id: 'admin_security', label: t('nav.adminSecurity'), icon: UserCheck },
      { id: 'track', label: t('nav.inspectComplaint'), icon: Search },
    ];
  } else if (isAdmin) {
    operationalItems = [
      { id: 'admin_dashboard', label: t('nav.operationsConsole'), icon: ShieldCheck },
      { id: 'admin_overview', label: t('nav.adminOverview'), icon: LayoutDashboard },
      { id: 'user_access_management', label: t('nav.userAccessManagement'), icon: Users },
      { id: 'department_management', label: t('nav.departmentManagement'), icon: Building2 },
      { id: 'department_accounts', label: t('nav.departmentAccounts'), icon: Mail },
      { id: 'admin_security', label: t('nav.adminSecurity'), icon: KeyRound },
      { id: 'admin_rewards', label: t('nav.rewardsGovernance'), icon: Award },
      { id: 'operational_analytics', label: t('nav.operationalTelemetry'), icon: Activity },
      { id: 'track', label: t('nav.inspectComplaint'), icon: Search },
    ].filter((item) => item.id === 'track' || canAccessAdminTab(user, item.id));
  }

  // Cross-cutting Historical and ML Intelligence
  const intelligenceItems = [
    { id: 'predict', label: t('nav.resolutionEstimator'), icon: Timer },
    { id: 'historical_analytics', label: t('nav.historicalAnalytics'), icon: BarChart3, badge: '50k' },
    { id: 'historical_complaints', label: t('nav.historicalArchive'), icon: FileSpreadsheet },
    { id: 'model-info', label: t('nav.modelGovernance'), icon: Cpu },
  ].filter((item) => isSuperAdmin || canAccessAdminTab(user, item.id));

  return (
    <>
      {/* Mobile overlay */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-[#19352E]/60 z-40 lg:hidden backdrop-blur-xs"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-[var(--night)] text-white flex flex-col justify-between border-r border-[#263340] transition-transform duration-200 ease-out lg:translate-x-0 ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="overflow-y-auto">
          {/* Brand header */}
          <div className="h-16 px-5 flex items-center justify-between border-b border-[#263340]">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-[2px] bg-[var(--survey-green)] border border-[#D9D3C5]/30 flex items-center justify-center text-white font-serif text-lg font-bold">
                U
              </div>
              <div>
                <h1 className="text-sm font-serif font-normal tracking-tight text-white leading-tight">
                  {t('common.appName')}
                </h1>
                <p className="text-[11px] text-[#D9D3C5]/75 font-sans">
                  {t('common.appSubtitle')}
                </p>
              </div>
            </div>

            {/* Mobile close */}
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden text-[#D9D3C5] hover:text-white p-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[4px] cursor-pointer"
              aria-label={t('nav.closeMenu')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* User Profile Mini Banner */}
          <div className="px-5 py-3 border-b border-[#263340] bg-[#16202A] flex items-center justify-between">
            <div className="truncate">
              <div className="text-xs font-semibold text-white truncate">
                {user?.full_name || 'Citizen User'}
              </div>
              <div className="text-[11px] text-[#E5B869] font-medium">
                {user?.role === 'super_admin'
                  ? t('nav.roles.super_admin')
                  : user?.role === 'admin'
                  ? t('nav.roles.admin')
                  : user?.role === 'department'
                  ? t('nav.roles.department', { dept: user?.department || 'Department' })
                  : user?.role === 'staff'
                  ? t('nav.roles.staff', { dept: user?.department || 'Staff' })
                  : t('nav.roles.citizen')}
              </div>
            </div>
            <UserCheck className="w-4 h-4 text-[#E5B869] shrink-0 ml-2" />
          </div>

          {/* Navigation Links */}
          <nav className="p-4 space-y-4" aria-label="Main Navigation">
            {/* Section 1: Active Role Operational Management */}
            <div>
              <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#C59A52]">
                {isCitizen && t('nav.citizenPortal')}
                {isStaff && t('nav.staffQueue', { dept: user?.department || 'Department' })}
                {isDepartment && t('nav.departmentPortal', { dept: user?.department || 'Department' })}
                {isSuperAdmin && t('nav.ownerCommand')}
                {isAdmin && t('nav.adminCommand')}
              </div>
              <div className="space-y-1 mt-1">
                {operationalItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        if (onCloseMobile) onCloseMobile();
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-md text-xs font-medium transition-colors text-left cursor-pointer ${
                        isActive
                          ? 'bg-[#254A40] text-white shadow-xs font-semibold'
                          : 'text-[#DCDDD4]/80 hover:bg-[#254A40]/40 hover:text-white'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#C59A52]' : 'text-[#DCDDD4]/60'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: Historical Intelligence & Model Governance (Admin & Owner) */}
            {(isAdmin || isSuperAdmin) && (
              <div>
                <div className="px-3 py-1.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-[#9AA5B1]">
                  {t('nav.historicalAndAi')}
                </div>
                <div className="space-y-1 mt-1">
                  {intelligenceItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(item.id);
                          if (onCloseMobile) onCloseMobile();
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[4px] text-xs font-medium transition-colors text-left cursor-pointer ${
                          isActive
                            ? 'bg-[var(--survey-green)] text-white font-semibold'
                            : 'text-[#D9D3C5]/85 hover:bg-[#16202A] hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-3 truncate">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#E5B869]' : 'text-[#9AA5B1]'}`} />
                          <span className="truncate">{item.label}</span>
                        </div>
                        {item.badge && (
                          <span className="text-[10px] bg-[#16202A] border border-[#263340] text-[#D9D3C5] px-1.5 py-0.5 rounded-[2px] font-mono">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </nav>
        </div>

        {/* Footer info & API status (Admin & Owner — hides internal DB/Model/API diagnostics from Citizens & Staff) */}
        {(isAdmin || isSuperAdmin) && (
          <div className="p-4 border-t border-[#263340] bg-[#16202A] shrink-0">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#9AA5B1]">{t('nav.operationalApi')}</span>
              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  apiHealth?.success ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    apiHealth?.success ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {apiHealth?.success ? t('common.online') : t('common.offline')}
              </span>
            </div>

            <div className="text-[11px] text-[#9AA5B1] space-y-1">
              <p className="flex justify-between">
                <span>{t('nav.database')}:</span>
                <span className="font-mono text-white/90">SQLite (WAL)</span>
              </p>
              <p className="flex justify-between">
                <span>{t('nav.model')}:</span>
                <span className="font-mono text-white/90">LightGBM_L2</span>
              </p>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
