import React, { useState, useEffect, Suspense, lazy } from 'react';
import Sidebar from './components/layout/Sidebar';
import TopBar from './components/layout/TopBar';
import LandingPage from './pages/LandingPage';
import { SkeletonList } from './components/ui/Skeleton';
import ForcePasswordChangeModal from './components/ui/ForcePasswordChangeModal';

const Overview = lazy(() => import('./pages/Overview'));
const PredictResolution = lazy(() => import('./pages/PredictResolution'));
const Complaints = lazy(() => import('./pages/Complaints'));
const Analytics = lazy(() => import('./pages/Analytics'));
const ModelInformation = lazy(() => import('./pages/ModelInformation'));

// Operational Platform Pages (lazy-loaded per role/route)
const CitizenDashboard = lazy(() => import('./pages/CitizenDashboard'));
const SubmitComplaint = lazy(() => import('./pages/SubmitComplaint'));
const ComplaintTracking = lazy(() => import('./pages/ComplaintTracking'));
const StaffWorkspace = lazy(() => import('./pages/StaffWorkspace'));
const DepartmentWorkspace = lazy(() => import('./pages/DepartmentWorkspace'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminOverview = lazy(() => import('./pages/AdminOverview'));
const UserAccessManagement = lazy(() => import('./pages/UserAccessManagement'));
const DepartmentManagement = lazy(() => import('./pages/DepartmentManagement'));
const DepartmentAccounts = lazy(() => import('./pages/DepartmentAccounts'));
const AdminAccountSettings = lazy(() => import('./pages/AdminAccountSettings'));
const OwnerDashboard = lazy(() => import('./pages/OwnerDashboard'));
const OwnerAdminGovernance = lazy(() => import('./pages/OwnerAdminGovernance'));
const OwnerWorkers = lazy(() => import('./pages/OwnerWorkers'));
const OwnerAnalytics = lazy(() => import('./pages/OwnerAnalytics'));
const OwnerSecurityCenter = lazy(() => import('./pages/OwnerSecurityCenter'));
const OperationalAnalytics = lazy(() => import('./pages/OperationalAnalytics'));
const CitizenRewards = lazy(() => import('./pages/CitizenRewards'));
const AdminRewards = lazy(() => import('./pages/AdminRewards'));

import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './i18n';
import { fetchHealth } from './services/api';
import { canAccessAdminTab } from './utils/permissions';

const PAGE_META = {
  // Citizen Views
  citizen_dashboard: {
    title: 'Citizen Service Workspace',
    subtitle: 'Track and manage your submitted service requests',
  },
  submit_complaint: {
    title: 'Submit New Service Request',
    subtitle: 'File a municipal service request with instant AI resolution estimate',
  },
  track: {
    title: 'Track Complaint Status',
    subtitle: 'Live chronological audit timeline and resolution progress',
  },
  citizen_rewards: {
    title: 'Civic Rewards & Leaderboards',
    subtitle: 'Verified contribution points, badges, and city/ward rankings',
  },

  // Staff & Department Views
  staff_workspace: {
    title: 'Staff Work Queue',
    subtitle: 'Acknowledge assignments, report blockers, and submit completion reports',
  },
  department_workspace: {
    title: 'Department Operations Portal',
    subtitle: 'Department-scoped complaint queue, field roster, and resolution tracking',
  },

  // Admin Views
  admin_dashboard: {
    title: 'Operations Management Console',
    subtitle: 'Dispatch complaints, manage priorities, and verify case closures',
  },
  department_management: {
    title: 'Department Management',
    subtitle: 'Configure municipal departments, worker associations, and category routing',
  },
  department_accounts: {
    title: 'Department Login Accounts',
    subtitle: 'Provision department credentials, temporary passwords, and SMTP invites',
  },
  owner_dashboard: {
    title: 'Platform Owner Command Center',
    subtitle: 'Complete platform oversight across citizens, admins, departments, workers, and complaints',
  },
  owner_admins: {
    title: 'Admin Governance',
    subtitle: 'Create operational Admins, assign permissions, and manage privileges',
  },
  owner_workers: {
    title: 'Platform Field Workers',
    subtitle: 'Monitor worker assignments, resolution performance, and evidence compliance',
  },
  owner_analytics: {
    title: 'Platform Analytics & Reports',
    subtitle: 'Department performance, ageing, borough trends, and CSV exports',
  },
  owner_security: {
    title: 'Security & Audit Center',
    subtitle: 'Login history, failed attempts, OTP recovery metadata, and audit trails',
  },
  admin_rewards: {
    title: 'Rewards & Recognition Governance',
    subtitle: 'Configure scoring rules, audit ledgers, and approve civic certificates',
  },
  operational_analytics: {
    title: 'Operational Telemetry & SLA Tracking',
    subtitle: 'Real-time performance metrics on live platform complaints',
  },

  // Cross-Cutting & Historical Archive
  predict: {
    title: 'Resolution Time Estimator',
    subtitle: 'Evaluate service request attributes using LightGBM_L2',
  },
  historical_complaints: {
    title: 'Historical Complaints Archive',
    subtitle: 'Filter and inspect NYC 311 archival records via DuckDB',
  },
  historical_analytics: {
    title: 'Historical Analytics (NYC 311)',
    subtitle: 'Turnaround distributions and category velocity from the 14.48 GB archive',
  },
  'model-info': {
    title: 'Model Governance & Information',
    subtitle: 'Technical specifications, training benchmarks, and operational bounds',
  },
  landing: {
    title: 'Public Platform Presentation',
    subtitle: 'Urban Resolution Intelligence Platform Overview',
  },
  overview: {
    title: 'Executive Platform Overview',
    subtitle: 'Platform metrics, recent requests, and historical distribution summary',
  },
};

class TabErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Tab runtime rendering exception:', error, errorInfo);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.activeTab !== this.props.activeTab && this.state.hasError) {
      this.setState({ hasError: false, error: null });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-2xl mx-auto my-8 p-6 bg-white border border-[#DCDDD4] rounded-xl shadow-sm text-center space-y-4">
          <div className="w-12 h-12 bg-[#B4483E]/10 text-[#B4483E] rounded-full flex items-center justify-center mx-auto">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h2 className="text-xl font-serif text-[#252C29]">Unable to Load Page</h2>
          <p className="text-xs text-[#68716A]">
            A rendering error occurred while displaying this view:
          </p>
          <div className="p-3 bg-[#ECEAE2]/60 rounded text-left text-xs font-mono text-[#B4483E] overflow-x-auto">
            {this.state.error?.message || 'Unknown render exception'}
          </div>
          <div className="pt-2 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="px-4 py-2 bg-[#254A40] text-white rounded text-xs font-semibold hover:bg-[#1E3B33] cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const ADMIN_ONLY_TABS = new Set([
  'admin_dashboard',
  'admin_overview',
  'user_access_management',
  'department_management',
  'department_accounts',
  'admin_security',
  'admin_rewards',
  'operational_analytics',
  'predict',
  'historical_complaints',
  'historical_analytics',
  'model-info',
  'overview',
]);

const SUPER_ADMIN_ONLY_TABS = new Set([
  'owner_dashboard',
  'owner_admins',
  'owner_workers',
  'owner_analytics',
  'owner_security',
]);

const STAFF_ONLY_TABS = new Set(['staff_workspace']);
const DEPARTMENT_ONLY_TABS = new Set(['department_workspace']);
const CITIZEN_ONLY_TABS = new Set(['citizen_dashboard', 'submit_complaint', 'citizen_rewards']);

function getDefaultTabForRole(role, user = null) {
  if (role === 'super_admin') return 'owner_dashboard';
  if (role === 'admin') {
    const candidates = [
      'admin_dashboard',
      'admin_overview',
      'user_access_management',
      'department_management',
      'department_accounts',
      'operational_analytics',
      'admin_security',
    ];
    return candidates.find((tab) => canAccessAdminTab(user, tab)) || 'track';
  }
  if (role === 'staff') return 'staff_workspace';
  if (role === 'department') return 'department_workspace';
  if (role === 'citizen') return 'citizen_dashboard';
  return 'landing';
}

function isTabAllowedForRole(tab, role, user = null) {
  if (!role) {
    return tab === 'landing';
  }
  if (!tab || tab === 'landing' || tab === 'login' || tab === 'register') return false;
  if (tab === 'track') return true;
  if (SUPER_ADMIN_ONLY_TABS.has(tab)) return role === 'super_admin';
  if (ADMIN_ONLY_TABS.has(tab)) {
    if (role === 'super_admin') return true;
    if (role === 'admin') return user ? canAccessAdminTab(user, tab) : true;
    return false;
  }
  if (STAFF_ONLY_TABS.has(tab)) return role === 'staff';
  if (DEPARTMENT_ONLY_TABS.has(tab)) return role === 'department';
  if (CITIZEN_ONLY_TABS.has(tab)) return role === 'citizen';
  return false;
}

function readTabFromHash(role, user = null) {
  if (typeof window === 'undefined') return getDefaultTabForRole(role, user);
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (!raw || raw === 'login' || raw === 'register') {
    return getDefaultTabForRole(role, user);
  }
  return isTabAllowedForRole(raw, role, user) ? raw : getDefaultTabForRole(role, user);
}

function MainApp() {
  const { user, loading: authLoading, isStaff, isDepartment, isAdmin, isSuperAdmin, isCitizen } = useAuth();
  const hasAdminAccess = isAdmin || isSuperAdmin;
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState(() => readTabFromHash(user?.role, user));
  const [initialAuthMode, setInitialAuthMode] = useState(() => {
    if (typeof window === 'undefined') return null;
    const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
    return raw === 'login' || raw === 'register' ? raw : null;
  });
  const [trackingRef, setTrackingRef] = useState(null);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [apiHealth, setApiHealth] = useState({ success: false, loading: true, data: null });
  const [isRefreshingHealth, setIsRefreshingHealth] = useState(false);
  const [prefilledComplaint, setPrefilledComplaint] = useState(null);

  // Sync tab when user logs in, switches persona, or logs out; wait until authLoading resolves
  useEffect(() => {
    if (authLoading) return;
    const nextTab = readTabFromHash(user?.role, user);
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      const currentHash = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
      if (!user && (currentHash === 'login' || currentHash === 'register')) {
        setInitialAuthMode(currentHash);
      } else {
        setInitialAuthMode(null);
        window.location.hash = `#/${nextTab}`;
      }
    }
  }, [user, authLoading]);

  useEffect(() => {
    if (authLoading) return undefined;
    const onHashChange = () => {
      const requested = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
      if (!requested) return;
      if (!user && (requested === 'login' || requested === 'register')) {
        setActiveTab('landing');
        setInitialAuthMode(requested);
        return;
      }
      if (isTabAllowedForRole(requested, user?.role, user)) {
        setActiveTab(requested);
      } else {
        const fallback = getDefaultTabForRole(user?.role, user);
        setActiveTab(fallback);
        window.location.hash = `#/${fallback}`;
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [user, authLoading]);

  // Poll backend health (Admin diagnostics only)
  const checkBackendHealth = async () => {
    setIsRefreshingHealth(true);
    const result = await fetchHealth();
    setApiHealth({
      success: result.success,
      loading: false,
      data: result.data || null,
      error: result.error || null,
    });
    setIsRefreshingHealth(false);
  };

  useEffect(() => {
    if (!hasAdminAccess) return undefined;
    checkBackendHealth();
    const interval = setInterval(checkBackendHealth, 30000);
    return () => clearInterval(interval);
  }, [hasAdminAccess]);

  // Universal role-guarded navigation callback
  const handleNavigate = (tab, param) => {
    const targetTab = isTabAllowedForRole(tab, user?.role, user)
      ? tab
      : getDefaultTabForRole(user?.role, user);
    if (targetTab === 'track' && param) {
      setTrackingRef(param);
    }
    setActiveTab(targetTab);
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${targetTab}`;
    }
  };

  // Bridge from historical complaints to prediction form
  const handleSelectComplaintForPredict = (complaint) => {
    if (!complaint) return;
    const prefill = {
      'Problem (formerly Complaint Type)':
        complaint['Problem (formerly Complaint Type)'] ||
        complaint.problem ||
        complaint.complaint_type ||
        'Dirty Conditions',
      'Problem Detail (formerly Descriptor)':
        complaint['Problem Detail (formerly Descriptor)'] ||
        complaint.problemDetail ||
        complaint.problem_detail ||
        'Trash / Illegal Dumping',
      'Agency': complaint['Agency'] || complaint.agency || 'DSNY',
      'Agency Name':
        complaint['Agency Name'] ||
        complaint.agencyName ||
        complaint.agency_name ||
        'Department of Sanitation',
      'Location Type':
        complaint['Location Type'] ||
        complaint.locationType ||
        complaint.location_type ||
        'Sidewalk',
      'Borough': complaint['Borough'] || complaint.borough || 'MANHATTAN',
      'Incident Zip':
        complaint['Incident Zip'] ||
        complaint.incidentZip ||
        complaint.incident_zip ||
        '10001',
      'City': complaint['City'] || complaint.city || 'NEW YORK',
      'Community Board':
        complaint['Community Board'] ||
        complaint.communityBoard ||
        complaint.community_board ||
        '05 MANHATTAN',
      'Council District':
        Number(complaint['Council District'] || complaint.councilDistrict || complaint.council_district) || 3,
      'Police Precinct':
        String(complaint['Police Precinct'] || complaint.policePrecinct || complaint.police_precinct || '14'),
      'Open Data Channel Type':
        complaint['Open Data Channel Type'] || complaint.channel || 'ONLINE',
      'Latitude':
        parseFloat(complaint['Latitude'] || complaint.latitude) || 40.7505,
      'Longitude':
        parseFloat(complaint['Longitude'] || complaint.longitude) || -73.9934,
      'Created Date': (
        complaint['Created Date'] ||
        complaint.createdDate ||
        complaint.created_date ||
        new Date().toISOString()
      ).replace(' ', 'T').slice(0, 16),
    };
    setPrefilledComplaint(prefill);
    setActiveTab('predict');
  };

  // Prevent rendering restricted dashboards before authentication session resolves
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[var(--paper)] flex items-center justify-center p-6">
        <div className="max-w-md w-full space-y-3">
          <SkeletonList rows={3} />
        </div>
      </div>
    );
  }

  // Public presentation / Landing Page for unauthenticated visitors (completely separate layout)
  if (!user || activeTab === 'landing') {
    return (
      <TabErrorBoundary activeTab="landing">
        <LandingPage
          onAuthenticated={(role) => handleNavigate(getDefaultTabForRole(role))}
          initialAuthMode={initialAuthMode}
          apiHealth={apiHealth}
        />
      </TabErrorBoundary>
    );
  }

  const currentMeta = PAGE_META[activeTab] || PAGE_META.citizen_dashboard;
  const translatedTitle = t(`pageMeta.${activeTab}.title`) !== `pageMeta.${activeTab}.title`
    ? t(`pageMeta.${activeTab}.title`)
    : currentMeta.title;
  const translatedSubtitle = t(`pageMeta.${activeTab}.subtitle`) !== `pageMeta.${activeTab}.subtitle`
    ? t(`pageMeta.${activeTab}.subtitle`)
    : currentMeta.subtitle;

  return (
    <div className="min-h-screen bg-[var(--paper)] flex flex-col font-sans text-[var(--ink)] selection:bg-[var(--survey-green)]/15 selection:text-[var(--survey-green)]">
      {/* Sidebar navigation */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => handleNavigate(tab)}
        apiHealth={apiHealth}
        isMobileOpen={isMobileOpen}
        onCloseMobile={() => setIsMobileOpen(false)}
      />

      {/* Main Content Area */}
      <div className="lg:pl-64 flex flex-col flex-1 min-w-0">
        {/* Top utility bar */}
        <TopBar
          title={translatedTitle}
          subtitle={translatedSubtitle}
          onOpenMobile={() => setIsMobileOpen(true)}
          apiHealth={apiHealth}
          onRefreshHealth={checkBackendHealth}
          isRefreshingHealth={isRefreshingHealth}
          onNavigate={handleNavigate}
        />

        {/* Workspace body */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto survey-enter" key={activeTab}>
          <TabErrorBoundary activeTab={activeTab}>
            <Suspense fallback={<SkeletonList rows={4} />}>
            {/* Operational Citizen Pages */}
            {isCitizen && activeTab === 'citizen_dashboard' && (
              <CitizenDashboard onNavigate={handleNavigate} />
            )}

            {isCitizen && activeTab === 'submit_complaint' && (
              <SubmitComplaint onNavigate={handleNavigate} />
            )}

            {activeTab === 'track' && (
              <ComplaintTracking
                initialRef={trackingRef}
                onNavigate={handleNavigate}
              />
            )}

            {isCitizen && activeTab === 'citizen_rewards' && <CitizenRewards />}

            {/* Operational Staff & Department Workspaces */}
            {isStaff && activeTab === 'staff_workspace' && (
              <StaffWorkspace onNavigate={handleNavigate} />
            )}

            {isDepartment && activeTab === 'department_workspace' && (
              <DepartmentWorkspace onNavigate={handleNavigate} />
            )}

            {/* Platform Owner / Super Admin Views */}
            {isSuperAdmin && activeTab === 'owner_dashboard' && (
              <OwnerDashboard onNavigate={handleNavigate} />
            )}

            {isSuperAdmin && activeTab === 'owner_admins' && <OwnerAdminGovernance />}

            {isSuperAdmin && activeTab === 'owner_workers' && <OwnerWorkers />}

            {isSuperAdmin && activeTab === 'owner_analytics' && <OwnerAnalytics />}

            {isSuperAdmin && activeTab === 'owner_security' && <OwnerSecurityCenter />}

            {/* Operational Admin Dashboard & Telemetry (Admin & Super Admin) */}
            {hasAdminAccess && activeTab === 'admin_dashboard' && (
              <AdminDashboard onNavigate={handleNavigate} />
            )}

            {hasAdminAccess && activeTab === 'admin_overview' && (
              <AdminOverview onNavigate={handleNavigate} />
            )}

            {hasAdminAccess && activeTab === 'user_access_management' && <UserAccessManagement />}

            {hasAdminAccess && activeTab === 'department_management' && <DepartmentManagement />}

            {hasAdminAccess && activeTab === 'department_accounts' && <DepartmentAccounts />}

            {hasAdminAccess && activeTab === 'admin_security' && <AdminAccountSettings />}

            {hasAdminAccess && activeTab === 'admin_rewards' && <AdminRewards />}

            {hasAdminAccess && activeTab === 'operational_analytics' && (
              <OperationalAnalytics onNavigate={handleNavigate} />
            )}

            {/* Historical Archive & AI Views (Admin & Super Admin) */}
            {hasAdminAccess && activeTab === 'predict' && (
              <PredictResolution
                apiHealth={apiHealth}
                initialData={prefilledComplaint}
              />
            )}

            {hasAdminAccess && activeTab === 'historical_complaints' && (
              <Complaints
                onSelectComplaintForPredict={handleSelectComplaintForPredict}
              />
            )}

            {hasAdminAccess && activeTab === 'historical_analytics' && <Analytics />}

            {hasAdminAccess && activeTab === 'overview' && (
              <Overview
                onNavigatePredict={() => handleNavigate('predict')}
                onNavigateComplaints={() => handleNavigate('historical_complaints')}
                onSelectComplaintForPredict={handleSelectComplaintForPredict}
              />
            )}

            {hasAdminAccess && activeTab === 'model-info' && (
              <ModelInformation
                apiHealth={apiHealth}
                onRefreshHealth={checkBackendHealth}
                isRefreshingHealth={isRefreshingHealth}
              />
            )}
            </Suspense>
          </TabErrorBoundary>
        </main>

        {/* Global Footer */}
        <footer className="border-t border-[var(--rule)] bg-[var(--sheet)] py-4 px-6 text-xs text-[var(--ink-2)] flex flex-col sm:flex-row items-center justify-between gap-2 mt-auto">
          <div>
            <span className="font-serif text-sm text-[var(--ink)]">{t('common.appName')}</span>
            <span className="ml-2 font-mono text-[11px] text-[var(--ink-2)]">v4.0 • {t('common.appSubtitle')}</span>
          </div>
          <div className="flex items-center gap-4 text-[11px]">
            {hasAdminAccess && (
              <>
                <span>{t('nav.model')}: LightGBM_L2</span>
                <span>{t('nav.database')}: SQLite (WAL)</span>
                <span>{t('nav.historicalArchive')}: DuckDB</span>
              </>
            )}
            <button
              type="button"
              onClick={() => handleNavigate('landing')}
              className="hover:text-[var(--ink)] underline underline-offset-2 cursor-pointer"
            >
              {t('pageMeta.landing.title')}
            </button>
          </div>
        </footer>
      </div>
      <ForcePasswordChangeModal />
    </div>
  );
}

function AppWithLanguage() {
  const { user } = useAuth();
  return (
    <LanguageProvider userId={user?.id || null}>
      <MainApp />
    </LanguageProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppWithLanguage />
    </AuthProvider>
  );
}
