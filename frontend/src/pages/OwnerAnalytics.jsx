import React, { useState, useEffect, useCallback } from 'react';
import { Download, RefreshCw, BarChart3, Award } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import { fetchOwnerAnalytics, downloadOwnerCsv } from '../services/api';
import { useLanguage } from '../i18n';

export default function OwnerAnalytics() {
  const { t } = useLanguage();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    const res = await fetchOwnerAnalytics();
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const ageing = data?.pending_ageing || {};
  const rewards = data?.rewards_summary || {};

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('owner.analyticsTitle')}
        subtitle={t('owner.analyticsSubtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => downloadOwnerCsv('complaints')}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('owner.exportComplaintsCsv')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => downloadOwnerCsv('departments')}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('owner.exportDepartmentsCsv')}
            </Button>
            <Button variant="outline" size="sm" onClick={loadAnalytics} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              {t('common.refresh')}
            </Button>
          </div>
        }
      />

      {errorMsg && <Notice variant="danger" title={t('common.error')}>{errorMsg}</Notice>}

      {/* Pending Ageing & Rewards Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[var(--survey-green)]" />
            {t('owner.pendingAgeingTitle')}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-3 rounded bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">&lt; 24h</div>
              <div className="text-lg font-mono font-bold">{ageing.under_24h ?? 0}</div>
            </div>
            <div className="p-3 rounded bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">1–3d</div>
              <div className="text-lg font-mono font-bold">{ageing.days_1_to_3 ?? 0}</div>
            </div>
            <div className="p-3 rounded bg-[#FDF4E5] border border-[#E5C99B]">
              <div className="text-[#8F5914]">3–7d</div>
              <div className="text-lg font-mono font-bold text-[#8F5914]">{ageing.days_3_to_7 ?? 0}</div>
            </div>
            <div className="p-3 rounded bg-[#FBECEB] border border-[#EBC0BC]">
              <div className="text-[#9B2C24]">&gt; 7d</div>
              <div className="text-lg font-mono font-bold text-[#9B2C24]">{ageing.over_7_days ?? 0}</div>
            </div>
          </div>
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)] flex items-center gap-2">
            <Award className="w-4 h-4 text-[var(--survey-green)]" />
            {t('owner.rewardsStatsTitle')}
          </h3>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-3 rounded bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">{t('owner.rewardAccounts')}</div>
              <div className="text-lg font-mono font-bold">{rewards.total_accounts ?? 0}</div>
            </div>
            <div className="p-3 rounded bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">{t('owner.rewardPoints')}</div>
              <div className="text-lg font-mono font-bold text-[var(--survey-green)]">{rewards.total_points_awarded ?? 0}</div>
            </div>
            <div className="p-3 rounded bg-[var(--paper)] border border-[var(--rule)]">
              <div className="text-[var(--ink-2)]">{t('owner.verifiedReports')}</div>
              <div className="text-lg font-mono font-bold">{rewards.verified_reports ?? 0}</div>
            </div>
          </div>
        </Card>
      </div>

      {/* Department Performance Table */}
      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-serif text-[var(--ink)]">{t('owner.deptPerformanceTitle')}</h3>
        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase text-[var(--ink-2)]">
                <th className="py-2 px-3">{t('owner.colDept')}</th>
                <th className="py-2 px-3">{t('owner.totalComplaints')}</th>
                <th className="py-2 px-3">{t('owner.resolvedComplaints')}</th>
                <th className="py-2 px-3">{t('owner.pendingComplaints')}</th>
                <th className="py-2 px-3">{t('owner.avgResolutionHours')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
              {(data?.department_performance || []).map((row) => (
                <tr key={row.department}>
                  <td className="py-2.5 px-3 font-mono font-semibold">{row.department}</td>
                  <td className="py-2.5 px-3 font-mono">{row.total}</td>
                  <td className="py-2.5 px-3 font-mono text-[#1D5E46]">{row.resolved}</td>
                  <td className="py-2.5 px-3 font-mono text-[#8F5914]">{row.pending}</td>
                  <td className="py-2.5 px-3 font-mono">{row.avg_resolution_hours ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Borough & Category Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)]">{t('owner.boroughDistTitle')}</h3>
          <div className="space-y-2 text-xs">
            {(data?.borough_distribution || []).map((b) => (
              <div key={b.borough} className="flex justify-between py-1.5 border-b border-[var(--rule)]">
                <span className="font-semibold">{b.borough}</span>
                <span className="font-mono">{b.total} ({b.resolved} {t('owner.resolvedShort')})</span>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-serif text-[var(--ink)]">{t('owner.categoryTrendsTitle')}</h3>
          <div className="space-y-2 text-xs">
            {(data?.category_trends || []).map((cat) => (
              <div key={cat.category} className="flex justify-between py-1.5 border-b border-[var(--rule)]">
                <span>{cat.category}</span>
                <span className="font-mono font-semibold">{cat.total}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
