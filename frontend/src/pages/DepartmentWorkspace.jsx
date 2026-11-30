import React, { useState, useEffect, useCallback } from 'react';
import { Building2, ClipboardList, Users, CheckCircle2, Clock, RefreshCw, Search, Eye } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import { fetchOperationalComplaints, fetchStaffList } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';

export default function DepartmentWorkspace({ onNavigate }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [complaints, setComplaints] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [cRes, sRes] = await Promise.all([
      fetchOperationalComplaints({ limit: 100 }),
      fetchStaffList(user?.department),
    ]);
    if (cRes.success) {
      setComplaints(cRes.data?.complaints || []);
    } else {
      setErrorMsg(cRes.error || t('common.unknownError'));
    }
    if (sRes.success) {
      setStaff(sRes.data?.staff || sRes.data || []);
    }
    setLoading(false);
  }, [user?.department, t]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const openCount = complaints.filter((c) => !['Resolved', 'Closed'].includes(c.status)).length;
  const resolvedCount = complaints.filter((c) => ['Resolved', 'Closed'].includes(c.status)).length;

  const filtered = complaints.filter((c) => {
    if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.reference_no || '').toLowerCase().includes(q) ||
      (c.problem || '').toLowerCase().includes(q) ||
      (c.incident_address || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`${user?.department_name || user?.department || t('deptWorkspace.title')}`}
        subtitle={t('deptWorkspace.subtitle', { dept: user?.department || '' })}
        actions={
          <Button variant="outline" size="sm" onClick={loadWorkspace} disabled={loading}>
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

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[var(--survey-green)]/10 text-[var(--survey-green)] flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('deptWorkspace.deptCode')}</div>
            <div className="text-lg font-mono font-bold text-[var(--ink)]">{user?.department || '—'}</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#EBF3FA] text-[#245C8F] flex items-center justify-center">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('deptWorkspace.totalAssigned')}</div>
            <div className="text-lg font-mono font-bold text-[var(--ink)]">{complaints.length}</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#FDF4E5] text-[#8F5914] flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('deptWorkspace.activeQueue')}</div>
            <div className="text-lg font-mono font-bold text-[var(--ink)]">{openCount}</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-[4px] bg-[#E8F3EE] text-[#1D5E46] flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--ink-2)]">{t('deptWorkspace.resolvedCount')}</div>
            <div className="text-lg font-mono font-bold text-[var(--ink)]">{resolvedCount}</div>
          </div>
        </Card>
      </div>

      {/* Department Complaints Table */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('deptWorkspace.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
          >
            <option value="ALL">{t('deptWorkspace.allStatuses')}</option>
            <option value="Submitted">Submitted</option>
            <option value="Assigned">Assigned</option>
            <option value="In Progress">In Progress</option>
            <option value="On Hold">On Hold</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
        </div>

        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--ink-2)]">
                <th className="py-2.5 px-3 font-semibold">{t('deptWorkspace.colRef')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptWorkspace.colCategory')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptWorkspace.colLocation')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptWorkspace.colAssignedStaff')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptWorkspace.colStatus')}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{t('deptWorkspace.colInspect')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--ink-2)]">
                    {t('common.loading')}
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--ink-2)]">
                    {t('deptWorkspace.emptyComplaints')}
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-[var(--paper)]/50">
                    <td className="py-3 px-3 font-mono font-semibold text-[var(--survey-green)]">
                      {c.reference_no}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[var(--ink)]">{c.problem}</div>
                      <div className="text-[11px] text-[var(--ink-2)]">{c.priority}</div>
                    </td>
                    <td className="py-3 px-3 text-[var(--ink-2)]">
                      {c.incident_address || c.borough || '—'}
                    </td>
                    <td className="py-3 px-3">
                      {c.assigned_staff_name || <span className="text-[var(--ink-2)] italic">{t('deptWorkspace.unassigned')}</span>}
                    </td>
                    <td className="py-3 px-3">
                      <span className="inline-flex px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[var(--paper)] border border-[var(--rule)]">
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onNavigate && onNavigate('track', c.reference_no)}
                      >
                        <Eye className="w-3.5 h-3.5 mr-1" />
                        {t('deptWorkspace.inspectBtn')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Department Staff Roster */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-serif text-[var(--ink)]">
          <Users className="w-4 h-4 text-[var(--survey-green)]" />
          <span>{t('deptWorkspace.staffRosterTitle')}</span>
        </div>
        {staff.length === 0 ? (
          <p className="text-xs text-[var(--ink-2)]">{t('deptWorkspace.noStaff')}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {staff.map((s) => (
              <div
                key={s.id}
                className="p-3 rounded-[4px] border border-[var(--rule)] bg-[var(--paper)]/50 flex items-center justify-between"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--ink)] truncate">{s.full_name}</div>
                  <div className="text-[11px] font-mono text-[var(--ink-2)] truncate">{s.email}</div>
                </div>
                <span className="ml-2 shrink-0 px-2 py-0.5 rounded-[2px] bg-[var(--sheet)] border border-[var(--rule)] font-mono text-[10px]">
                  {s.active_ticket_count ?? 0} {t('deptWorkspace.activeTickets')}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
