import React, { useState, useEffect, useCallback } from 'react';
import {
  Crown,
  Users,
  ShieldCheck,
  Building2,
  Briefcase,
  FileText,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  RefreshCw,
  ArrowRight,
  Lock,
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchOwnerOverview,
  fetchOperationalComplaints,
  fetchAdminCitizens,
  fetchDepartments,
  fetchOwnerWorkers,
} from '../services/api';
import { useLanguage } from '../i18n';

export default function OwnerDashboard({ onNavigate }) {
  const { t } = useLanguage();
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  // Global search across citizens, complaints, departments, workers
  const [globalQuery, setGlobalQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchOwnerOverview();
    if (res.success && res.data) {
      setOverview(res.data);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleGlobalSearch = async (e) => {
    e.preventDefault();
    const q = globalQuery.trim().toLowerCase();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    const [cRes, citRes, deptRes, wrkRes] = await Promise.all([
      fetchOperationalComplaints({ search: q, limit: 8 }),
      fetchAdminCitizens({ search: q }),
      fetchDepartments({ search: q }),
      fetchOwnerWorkers(),
    ]);
    const workers = (wrkRes.success ? wrkRes.data : []).filter(
      (w) =>
        (w.full_name || '').toLowerCase().includes(q) ||
        (w.email || '').toLowerCase().includes(q) ||
        (w.department || '').toLowerCase().includes(q)
    );
    setSearchResults({
      complaints: cRes.success ? cRes.data?.complaints || [] : [],
      citizens: citRes.success ? (citRes.data || []).slice(0, 6) : [],
      departments: deptRes.success ? (deptRes.data || []).slice(0, 6) : [],
      workers: workers.slice(0, 6),
    });
    setSearching(false);
  };

  const u = overview?.users || {};
  const d = overview?.departments || {};
  const da = overview?.department_accounts || {};
  const c = overview?.complaints || {};

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('owner.dashboardTitle')}
        subtitle={t('owner.dashboardSubtitle')}
        actions={
          <Button variant="outline" size="sm" onClick={loadOverview} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        }
      />

      {errorMsg && (
        <Notice variant="danger" title={t('common.error')}>
          {errorMsg}
        </Notice>
      )}

      {/* Global Platform Search */}
      <Card className="p-4">
        <form onSubmit={handleGlobalSearch} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder={t('owner.globalSearchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" loading={searching}>
              {t('common.search')}
            </Button>
            {searchResults && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setGlobalQuery('');
                  setSearchResults(null);
                }}
              >
                {t('common.clear')}
              </Button>
            )}
          </div>
        </form>

        {searchResults && (
          <div className="mt-4 pt-4 border-t border-[var(--rule)] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="font-semibold text-[var(--ink)] mb-1.5">{t('owner.searchComplaints')} ({searchResults.complaints.length})</div>
              {searchResults.complaints.length === 0 ? (
                <div className="text-[var(--ink-2)]">{t('owner.noMatches')}</div>
              ) : (
                <ul className="space-y-1">
                  {searchResults.complaints.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onNavigate && onNavigate('track', item.reference_no)}
                        className="text-left text-[var(--survey-green)] hover:underline font-mono cursor-pointer"
                      >
                        {item.reference_no} — {item.problem}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-semibold text-[var(--ink)] mb-1.5">{t('owner.searchCitizens')} ({searchResults.citizens.length})</div>
              {searchResults.citizens.length === 0 ? (
                <div className="text-[var(--ink-2)]">{t('owner.noMatches')}</div>
              ) : (
                <ul className="space-y-1">
                  {searchResults.citizens.map((item) => (
                    <li key={item.id} className="truncate text-[var(--ink-2)]">
                      <span className="font-semibold text-[var(--ink)]">{item.full_name}</span> ({item.email})
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-semibold text-[var(--ink)] mb-1.5">{t('owner.searchDepartments')} ({searchResults.departments.length})</div>
              {searchResults.departments.length === 0 ? (
                <div className="text-[var(--ink-2)]">{t('owner.noMatches')}</div>
              ) : (
                <ul className="space-y-1">
                  {searchResults.departments.map((item) => (
                    <li key={item.id} className="truncate text-[var(--ink-2)]">
                      <span className="font-mono font-semibold text-[var(--ink)]">{item.department_code}</span> — {item.department_name}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-semibold text-[var(--ink)] mb-1.5">{t('owner.searchWorkers')} ({searchResults.workers.length})</div>
              {searchResults.workers.length === 0 ? (
                <div className="text-[var(--ink-2)]">{t('owner.noMatches')}</div>
              ) : (
                <ul className="space-y-1">
                  {searchResults.workers.map((item) => (
                    <li key={item.id} className="truncate text-[var(--ink-2)]">
                      <span className="font-semibold text-[var(--ink)]">{item.full_name}</span> ({item.department || '—'})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Primary Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[var(--survey-green)]/10 text-[var(--survey-green)] flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('owner.kpiCitizens')}</div>
            <div className="text-xl font-mono font-bold text-[var(--ink)]">{u.total_citizens ?? 0}</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#EBF3FA] text-[#245C8F] flex items-center justify-center">
            <Crown className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('owner.kpiAdmins')}</div>
            <div className="text-xl font-mono font-bold text-[var(--ink)]">
              {(u.total_admins ?? 0) + (u.total_super_admins ?? 0)}
            </div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#FDF4E5] text-[#8F5914] flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('owner.kpiDepartments')}</div>
            <div className="text-xl font-mono font-bold text-[var(--ink)]">
              {d.total_departments ?? 0} <span className="text-xs font-normal text-[var(--ink-2)]">({da.total_department_accounts ?? 0} {t('owner.accts')})</span>
            </div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#E8F3EE] text-[#1D5E46] flex items-center justify-center">
            <Briefcase className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('owner.kpiWorkers')}</div>
            <div className="text-xl font-mono font-bold text-[var(--ink)]">{u.total_workers ?? 0}</div>
          </div>
        </Card>
      </div>

      {/* Complaint Breakdown & Account Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="p-4 sm:p-5 lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-[var(--ink)] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--survey-green)]" />
              {t('owner.complaintBreakdownTitle')}
            </h3>
            <Button size="sm" variant="outline" onClick={() => onNavigate && onNavigate('admin_dashboard')}>
              {t('owner.openConsoleBtn')}
              <ArrowRight className="w-3.5 h-3.5 ml-1" />
            </Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">{t('owner.totalComplaints')}</div>
              <div className="text-lg font-mono font-bold text-[var(--ink)] mt-0.5">{c.total_complaints ?? 0}</div>
            </div>
            <div className="p-3 rounded-[4px] bg-[#FDF4E5]/60 border border-[#E5C99B]">
              <div className="text-[#8F5914] flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {t('owner.pendingComplaints')}</div>
              <div className="text-lg font-mono font-bold text-[#8F5914] mt-0.5">{c.pending_complaints ?? 0}</div>
            </div>
            <div className="p-3 rounded-[4px] bg-[#EBF3FA]/60 border border-[#B8D2EA]">
              <div className="text-[#245C8F]">{t('owner.assignedComplaints')}</div>
              <div className="text-lg font-mono font-bold text-[#245C8F] mt-0.5">{c.assigned_in_progress_complaints ?? 0}</div>
            </div>
            <div className="p-3 rounded-[4px] bg-[#E8F3EE]/70 border border-[#B7DBC9]">
              <div className="text-[#1D5E46] flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> {t('owner.resolvedComplaints')}</div>
              <div className="text-lg font-mono font-bold text-[#1D5E46] mt-0.5">{c.resolved_complaints ?? 0}</div>
            </div>
            <div className="p-3 rounded-[4px] bg-[#FBECEB]/70 border border-[#EBC0BC]">
              <div className="text-[#9B2C24] flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> {t('owner.rejectedComplaints')}</div>
              <div className="text-lg font-mono font-bold text-[#9B2C24] mt-0.5">{c.rejected_complaints ?? 0}</div>
            </div>
            <div className="p-3 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">{t('owner.awaitingVerification')}</div>
              <div className="text-lg font-mono font-bold text-[var(--ink)] mt-0.5">{c.awaiting_verification_complaints ?? 0}</div>
            </div>
          </div>
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--survey-green)]" />
            {t('owner.accountHealthTitle')}
          </h3>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-[var(--rule)]">
              <span className="text-[var(--ink-2)]">{t('owner.activeUsers')}</span>
              <span className="font-mono font-semibold text-[#1D5E46]">{u.active_users ?? 0}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[var(--rule)]">
              <span className="text-[var(--ink-2)]">{t('owner.inactiveUsers')}</span>
              <span className="font-mono font-semibold text-[#9B2C24]">{u.inactive_users ?? 0}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[var(--rule)]">
              <span className="text-[var(--ink-2)]">{t('owner.activeDepts')}</span>
              <span className="font-mono font-semibold">{d.active_departments ?? 0} / {d.total_departments ?? 0}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[var(--ink-2)]">{t('owner.activeDeptAccts')}</span>
              <span className="font-mono font-semibold">{da.active_department_accounts ?? 0} / {da.total_department_accounts ?? 0}</span>
            </div>
          </div>
        </Card>
      </div>

      {/* Recent Platform Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-[var(--ink)] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[var(--survey-green)]" />
              {t('owner.recentAuditTitle')}
            </h3>
            <Button size="sm" variant="outline" onClick={() => onNavigate && onNavigate('owner_security')}>
              {t('owner.securityCenterBtn')}
            </Button>
          </div>
          <div className="space-y-2 text-xs">
            {(overview?.recent_audit || []).length === 0 ? (
              <p className="text-[var(--ink-2)]">{t('owner.noAuditEvents')}</p>
            ) : (
              (overview?.recent_audit || []).slice(0, 6).map((a) => (
                <div key={a.id} className="p-2.5 rounded-[4px] bg-[var(--paper)]/60 border border-[var(--rule)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--ink)]">{a.action}</span>
                    <span className="font-mono text-[10px] text-[var(--ink-2)]">{a.created_at}</span>
                  </div>
                  <div className="text-[11px] text-[var(--ink-2)] truncate mt-0.5">
                    {a.actor_email} → {a.target_email || '—'}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)]">{t('owner.recentLoginsTitle')}</h3>
          <div className="space-y-2 text-xs">
            {(overview?.recent_logins || []).length === 0 ? (
              <p className="text-[var(--ink-2)]">{t('owner.noLoginEvents')}</p>
            ) : (
              (overview?.recent_logins || []).slice(0, 6).map((l) => (
                <div key={l.id} className="p-2.5 rounded-[4px] bg-[var(--paper)]/60 border border-[var(--rule)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-[var(--ink)] truncate">{l.email}</div>
                    <div className="text-[11px] text-[var(--ink-2)]">{l.role || l.account_type} • {l.created_at}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-[2px] font-mono text-[10px] font-semibold ${l.success ? 'bg-[#E8F3EE] text-[#1D5E46]' : 'bg-[#FBECEB] text-[#9B2C24]'}`}>
                    {l.success ? 'OK' : l.failure_reason || 'FAILED'}
                  </span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
