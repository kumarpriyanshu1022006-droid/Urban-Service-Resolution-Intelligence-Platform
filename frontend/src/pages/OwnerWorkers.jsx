import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Search, Power } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import Modal from '../components/ui/Modal';
import SectionHeader from '../components/ui/SectionHeader';
import { fetchOwnerWorkers, toggleOwnerWorkerStatus } from '../services/api';
import { useLanguage } from '../i18n';

export default function OwnerWorkers() {
  const { t } = useLanguage();
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [confirmWorker, setConfirmWorker] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadWorkers = useCallback(async () => {
    setLoading(true);
    const res = await fetchOwnerWorkers(deptFilter);
    if (res.success) {
      setWorkers(res.data || []);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [deptFilter, t]);

  useEffect(() => {
    loadWorkers();
  }, [loadWorkers]);

  const handleToggle = async () => {
    if (!confirmWorker) return;
    setSubmitting(true);
    const res = await toggleOwnerWorkerStatus(confirmWorker.id, !confirmWorker.is_active);
    setSubmitting(false);
    setConfirmWorker(null);
    if (!res.success) {
      setErrorMsg(res.error || t('common.unknownError'));
      return;
    }
    setSuccessMsg(t('owner.workerStatusUpdated'));
    loadWorkers();
  };

  const depts = Array.from(new Set(workers.map((w) => w.department).filter(Boolean))).sort();
  const filtered = workers.filter((w) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (w.full_name || '').toLowerCase().includes(q) ||
      (w.email || '').toLowerCase().includes(q) ||
      (w.department || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('owner.workersTitle')}
        subtitle={t('owner.workersSubtitle')}
        actions={
          <Button variant="outline" size="sm" onClick={loadWorkers} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        }
      />

      {errorMsg && <Notice variant="danger" title={t('common.error')}>{errorMsg}</Notice>}
      {successMsg && <Notice variant="success" title={t('common.success')}>{successMsg}</Notice>}

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('owner.workerSearchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px]"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px]"
          >
            <option value="ALL">{t('common.all')}</option>
            {depts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>

        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--ink-2)]">
                <th className="py-2.5 px-3 font-semibold">{t('owner.colWorker')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colDept')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colAssigned')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colResolved')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colEvidence')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('common.status')}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-[var(--ink-2)]">{t('common.loading')}</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-8 text-center text-[var(--ink-2)]">{t('owner.noMatches')}</td></tr>
              ) : (
                filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-[var(--paper)]/50">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[var(--ink)]">{w.full_name}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-2)]">{w.email}</div>
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold">{w.department || '—'}</td>
                    <td className="py-3 px-3 font-mono">{w.total_assigned ?? 0} ({w.active_tickets ?? 0} {t('deptWorkspace.activeTickets')})</td>
                    <td className="py-3 px-3 font-mono text-[#1D5E46]">{w.resolved_tickets ?? 0}</td>
                    <td className="py-3 px-3 font-mono">{w.evidence_uploads ?? 0}</td>
                    <td className="py-3 px-3">
                      <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold ${w.is_active ? 'bg-[#E8F3EE] text-[#1D5E46]' : 'bg-[#FBECEB] text-[#9B2C24]'}`}>
                        {w.is_active ? t('deptAccounts.activeBadge') : t('deptAccounts.inactiveBadge')}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Button size="sm" variant={w.is_active ? 'danger' : 'primary'} onClick={() => setConfirmWorker(w)}>
                        <Power className="w-3 h-3 mr-1" />
                        {w.is_active ? t('deptAccounts.deactivateBtn') : t('deptAccounts.activateBtn')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal isOpen={Boolean(confirmWorker)} onClose={() => setConfirmWorker(null)} title={t('deptAccounts.confirmTitle')}>
        <div className="space-y-4 text-xs">
          <p className="text-[var(--ink-2)]">
            {confirmWorker?.is_active ? t('owner.confirmDeactivateWorkerText') : t('owner.confirmActivateWorkerText')}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmWorker(null)}>{t('common.cancel')}</Button>
            <Button type="button" variant="primary" size="sm" loading={submitting} onClick={handleToggle}>{t('common.confirm')}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
