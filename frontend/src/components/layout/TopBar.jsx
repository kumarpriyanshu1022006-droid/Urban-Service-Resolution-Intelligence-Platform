import React, { useState, useEffect } from 'react';
import { Menu, RefreshCw, Bell, Shield, User, Briefcase, Globe, LogIn, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../i18n';
import { fetchUserNotifications, markNotificationRead } from '../../services/api';
import AuthModal from '../ui/AuthModal';

export default function TopBar({
  title,
  subtitle,
  onOpenMobile,
  apiHealth,
  onRefreshHealth,
  isRefreshingHealth,
  onNavigate
}) {
  const { user, logout } = useAuth();
  const { lang, setLanguage, t } = useLanguage();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const [showRoleMenu, setShowRoleMenu] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);

  // Fetch notifications
  useEffect(() => {
    let ignore = false;
    async function loadNotifs() {
      if (!user) return;
      const res = await fetchUserNotifications();
      if (!ignore && res.success && res.data) {
        setNotifications(res.data.notifications || []);
        setUnreadCount(res.data.unread_count || 0);
      }
    }
    loadNotifs();
    const interval = setInterval(loadNotifs, 15000);
    return () => {
      ignore = true;
      clearInterval(interval);
    };
  }, [user]);

  const handleMarkRead = async (notif) => {
    await markNotificationRead(notif.id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === notif.id ? { ...n, is_read: 1 } : n))
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
    if (notif.reference_no && onNavigate) {
      setShowNotifMenu(false);
      onNavigate('track', notif.reference_no);
    }
  };

  return (
    <header className="h-16 bg-[var(--sheet)] border-b border-[var(--rule)] px-4 sm:px-6 flex items-center justify-between sticky top-0 z-30">
      {/* Left: Mobile hamburger & title context */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          className="lg:hidden p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:bg-[var(--paper)] hover:text-[var(--ink)] transition-colors cursor-pointer"
          aria-label={t('nav.openMenu')}
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-serif font-normal text-[var(--ink)] truncate">
              {title}
            </h2>
          </div>
          {subtitle && (
            <p className="text-xs text-[var(--ink-2)] hidden md:block truncate">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      {/* Right Controls: Language Switcher, Role Switcher, Notifications, API Health */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* EN / हिन्दी Language Switcher */}
        <div
          className="flex items-center bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] p-0.5 text-xs font-semibold"
          role="group"
          aria-label={t('common.switchLanguage')}
        >
          <Globe className="w-3.5 h-3.5 text-[var(--survey-green)] ml-1.5 mr-1 hidden sm:inline shrink-0" />
          <button
            type="button"
            onClick={() => setLanguage('en')}
            className={`px-2.5 py-1 min-h-[32px] rounded-[2px] transition-colors cursor-pointer ${
              lang === 'en' ? 'bg-[var(--survey-green)] text-white' : 'text-[var(--ink)] hover:bg-[var(--sheet)]'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setLanguage('hi')}
            className={`px-2.5 py-1 min-h-[32px] rounded-[2px] transition-colors cursor-pointer ${
              lang === 'hi' ? 'bg-[var(--survey-green)] text-white' : 'text-[var(--ink)] hover:bg-[var(--sheet)]'
            }`}
          >
            हिन्दी
          </button>
        </div>

        {/* Quick Role Switcher Pill Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowRoleMenu(!showRoleMenu)}
            title={t('topBar.demoSwitcher')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] rounded-[4px] bg-[var(--paper)] hover:bg-[#EDE8DC] border border-[var(--rule)] text-xs font-medium text-[var(--ink)] transition-colors cursor-pointer"
          >
            {user?.role === 'admin' || user?.role === 'super_admin' ? (
              <Shield className="w-3.5 h-3.5 text-[var(--survey-green)]" />
            ) : user?.role === 'staff' || user?.role === 'department' ? (
              <Briefcase className="w-3.5 h-3.5 text-[var(--survey-green)]" />
            ) : (
              <User className="w-3.5 h-3.5 text-[var(--survey-green)]" />
            )}
            <span className="hidden sm:inline font-semibold">{user?.full_name || t('topBar.selectRole')}</span>
            <span className="font-mono text-[10px] text-[var(--ink-2)] bg-[var(--sheet)] px-1.5 py-0.5 rounded-[2px] border border-[var(--rule)]">
              {user?.role === 'super_admin'
                ? 'Owner'
                : user?.role === 'admin'
                ? 'Admin'
                : user?.role === 'staff' || user?.role === 'department'
                ? user?.department
                : t('common.language') === 'भाषा'
                ? 'नागरिक'
                : 'Citizen'}
            </span>
          </button>

          {showRoleMenu && (
            <div className="absolute right-0 mt-2 w-64 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] shadow-xl p-3 z-50 space-y-2.5">
              <div className="pb-2 border-b border-[var(--rule)]">
                <div className="text-xs font-semibold text-[var(--ink)] truncate">
                  {user?.full_name || 'Authenticated User'}
                </div>
                <div className="text-[11px] font-mono text-[var(--ink-2)] truncate">
                  {user?.email || '—'}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowRoleMenu(false);
                  setShowAuthModal(true);
                }}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-[4px] border border-[var(--rule)] bg-[var(--paper)] hover:bg-[var(--survey-green)] hover:text-white text-xs font-semibold text-[var(--ink)] transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{t('authModal.openAuth')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowRoleMenu(false);
                  logout();
                  if (onNavigate) onNavigate('landing');
                }}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-[4px] border border-[#EBC0BC] bg-[#FBECEB] hover:bg-[#B4483E] hover:text-white text-xs font-semibold text-[#9B2C24] transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('forcePassword.signOutBtn')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Notifications Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowNotifMenu(!showNotifMenu)}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:bg-[var(--paper)] hover:text-[var(--ink)] relative transition-colors cursor-pointer"
            aria-label={t('topBar.notifications')}
            title={t('topBar.notifications')}
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--brick)] ring-2 ring-[var(--sheet)]" />
            )}
          </button>

          {showNotifMenu && (
            <div className="absolute right-0 mt-2 w-80 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] shadow-xl p-3 z-50 space-y-2 max-h-96 overflow-y-auto">
              <div className="flex items-center justify-between border-b border-[var(--rule)] pb-2">
                <span className="text-xs font-semibold text-[var(--ink)]">{t('topBar.notifications')}</span>
                <span className="font-mono text-[11px] text-[var(--ink-2)]">{t('topBar.unreadCount', { count: unreadCount })}</span>
              </div>

              {notifications.length === 0 ? (
                <p className="text-xs text-[var(--ink-2)] py-4 text-center">{t('topBar.noNotifications')}</p>
              ) : (
                <div className="space-y-1.5">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleMarkRead(n)}
                      className={`w-full text-left p-2 rounded-[4px] text-xs transition-colors cursor-pointer ${
                        !n.is_read ? 'bg-[var(--paper)] font-medium' : 'hover:bg-[var(--paper)]/60 text-[var(--ink-2)]'
                      }`}
                    >
                      <div className="flex justify-between items-baseline">
                        <span className="text-[var(--ink)] font-semibold">{n.title}</span>
                        <span className="font-mono text-[10px] text-[var(--ink-2)]">{n.created_at?.split(' ')[1] || ''}</span>
                      </div>
                      <p className="text-[11px] text-[var(--ink-2)] line-clamp-2 mt-0.5">{n.message}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Backend health pill (Admin & Platform Owner only) */}
        {(user?.role === 'admin' || user?.role === 'super_admin') && (
          <div className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)] text-xs text-[var(--ink)]">
            <span
              className={`w-2 h-2 rounded-full ${
                apiHealth?.success ? 'bg-[var(--leaf)]' : 'bg-[var(--ochre)]'
              }`}
            />
            <button
              type="button"
              onClick={onRefreshHealth}
              disabled={isRefreshingHealth}
              aria-label="Refresh backend status"
              title="Refresh backend status"
              className="text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshingHealth ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthenticated={(role) => {
          if (onNavigate) {
            if (role === 'super_admin') onNavigate('owner_dashboard');
            else if (role === 'admin') onNavigate('admin_dashboard');
            else if (role === 'department') onNavigate('department_workspace');
            else if (role === 'staff') onNavigate('staff_workspace');
            else onNavigate('citizen_dashboard');
          }
        }}
      />
    </header>
  );
}
