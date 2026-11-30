import React, { useState, useEffect, useCallback } from 'react';
import { Users, Building2, FileText, RefreshCw, ShieldCheck, Clock } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import StatusBadge from '../components/ui/StatusBadge';
import { fetchAdminOverview } from '../services/api';
import { useLanguage } from '../i18n';

export default function AdminOverview({ onNavigate }) {
  const { t } = useLanguage();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchAdminOverview();
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const m = data?.metrics || {};
  const deptWorkload = data?.department_workload || [];
  const recentUsers = data?.recent_registrations || [];
  const recentComplaints = data?.recent_complaints || [];

  return (
    <div className="space-y-6">
      <SectionHeader
        index="05"
        title={t('adminControl.overviewTitle')}
        subtitle={t('adminControl.overviewSubtitle')}
        action={
          <Button size="sm" variant="outline" onClick={loadOverview}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            {t('common.refresh')}
          </Button>
        }
      />

      {error && (
        <Notice variant="danger" title={t('common.error')}>
          <div className="flex items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="xs" variant="outline" onClick={loadOverview}>
              {t('common.refresh')}
            </Button>
          </div>
        </Notice>
      )}

      {loading && !data ? (
        <div className="py-12 text-center text-xs text-[var(--ink-2)]">{t('common.loading')}</div>
      ) : (
        <>
          {/* Primary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-px bg-[var(--rule)] border border-[var(--rule)] rounded-[2px] overflow-hidden">
            {[
              { label: t('adminControl.kpiCitizens'), val: m.total_citizens || 0, tone: 'text-[var(--ink)]' },
              { label: t('adminControl.kpiStaff'), val: m.total_staff || 0, tone: 'text-[var(--survey-green)]' },
              { label: t('adminControl.kpiActiveDepts'), val: m.active_departments || 0, tone: 'text-[var(--survey-green)]' },
              { label: t('adminControl.kpiTotalComplaints'), val: m.total_complaints || 0, tone: 'text-[var(--ink)]' },
              { label: t('adminControl.kpiPending'), val: m.pending_complaints || 0, tone: 'text-[#8B5A06]' },
              { label: t('adminControl.kpiAssigned'), val: m.assigned_complaints || 0, tone: 'text-[var(--ink)]' },
              { label: t('adminControl.kpiVerifyPending'), val: m.verification_pending || 0, tone: 'text-[var(--brick)]' },
              { label: t('adminControl.kpiResolved'), val: m.resolved_complaints || 0, tone: 'text-[#367454]' },
            ].map((kpi) => (
              <div key={kpi.label} className="p-3.5 bg-[var(--sheet)]">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)] line-clamp-1">
                  {kpi.label}
                </div>
                <div className={`font-serif text-2xl tabular-nums mt-1 ${kpi.tone}`}>{kpi.val}</div>
              </div>
            ))}
          </div>

          {/* Department-wise Workload */}
          <Card
            title={t('adminControl.deptWorkloadTitle')}
            action={
              onNavigate && (
                <Button size="xs" variant="outline" onClick={() => onNavigate('department_management')}>
                  <Building2 className="w-3 h-3 mr-1" /> {t('nav.departmentManagement')}
                </Button>
              )
            }
          >
            {deptWorkload.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--ink-2)]">{t('deptMgmt.noDeptsFound')}</div>
            ) : (
              <div className="overflow-x-auto -mx-5 -my-5">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                      <th className="px-5 py-2.5 font-semibold">{t('deptMgmt.colDeptName')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('deptMgmt.colDeptCode')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('deptMgmt.colStatus')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{t('adminControl.kpiPending')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right">{t('adminControl.kpiResolved')}</th>
                      <th className="px-5 py-2.5 font-semibold text-right">{t('adminControl.kpiTotalComplaints')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rule)]">
                    {deptWorkload.map((d) => (
                      <tr key={d.department_code} className="hover:bg-[var(--paper)]/60">
                        <td className="px-5 py-2.5 font-medium text-[var(--ink)]">{d.department_name}</td>
                        <td className="px-3 py-2.5 font-mono font-bold text-[#254A40]">{d.department_code}</td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              d.status === 'Active'
                                ? 'bg-[#367454]/15 text-[#367454]'
                                : 'bg-[#ECEAE2] text-[#68716A]'
                            }`}
                          >
                            {d.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#8B5A06]">{d.open_complaints || 0}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#367454]">{d.closed_complaints || 0}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold text-[var(--ink)]">{d.total_complaints || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Recent Registrations + Recent Complaint Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card
              title={t('adminControl.recentRegistrations')}
              action={
                onNavigate && (
                  <Button size="xs" variant="outline" onClick={() => onNavigate('user_access_management')}>
                    <Users className="w-3 h-3 mr-1" /> {t('nav.userAccessManagement')}
                  </Button>
                )
              }
            >
              {recentUsers.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--ink-2)]">{t('adminControl.noRecords')}</div>
              ) : (
                <div className="space-y-2 text-xs">
                  {recentUsers.map((u) => (
                    <div
                      key={u.id}
                      className="p-2.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--ink)] truncate">{u.full_name}</div>
                        <div className="font-mono text-[11px] text-[var(--ink-2)] truncate">{u.email}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="px-2 py-0.5 rounded bg-white border border-[var(--rule)] font-mono text-[10px] uppercase text-[#254A40]">
                          {u.role}{u.department ? ` • ${u.department}` : ''}
                        </span>
                        <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">
                          {(u.created_at || '').slice(0, 10)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card
              title={t('adminControl.recentActivity')}
              action={
                onNavigate && (
                  <Button size="xs" variant="outline" onClick={() => onNavigate('admin_dashboard')}>
                    <ShieldCheck className="w-3 h-3 mr-1" /> {t('nav.operationsConsole')}
                  </Button>
                )
              }
            >
              {recentComplaints.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--ink-2)]">{t('adminControl.noRecords')}</div>
              ) : (
                <div className="space-y-2 text-xs">
                  {recentComplaints.map((c) => (
                    <div
                      key={c.reference_no}
                      className="p-2.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#254A40]">{c.reference_no}</span>
                          <span className="text-[11px] text-[var(--ink-2)]">{c.assigned_department || '—'}</span>
                        </div>
                        <div className="text-[var(--ink)] truncate">{c.problem}</div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <StatusBadge status={c.status} />
                        <div className="font-mono text-[10px] text-[var(--ink-2)] flex items-center justify-end gap-1">
                          <Clock className="w-3 h-3" /> {(c.updated_at || c.created_at || '').slice(0, 16)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
