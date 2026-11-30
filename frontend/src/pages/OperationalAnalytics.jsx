import React, { useState, useEffect } from 'react';
import { BarChart3, AlertTriangle, Clock, CheckCircle2, RefreshCw, ArrowRight, ShieldCheck } from 'lucide-react';
import Card from '../components/ui/Card';
import StatCard from '../components/ui/StatCard';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import { fetchOperationalAnalytics } from '../services/api';
import { useLanguage } from '../i18n';

export default function OperationalAnalytics({ onNavigate }) {
  const { t } = useLanguage();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadAnalytics = async () => {
    setLoading(true);
    setError(null);
    const res = await fetchOperationalAnalytics();
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.error || 'Failed to load operational analytics.');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  const overdueCases = data?.overdue_cases || [];
  const deptStats = data?.department_stats || [];
  const closedComparisons = data?.closed_duration_comparisons || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <SectionHeader
        index="08"
        title={t('operationalAnalytics.title')}
        subtitle={t('operationalAnalytics.subtitle')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadAnalytics}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {t('common.refresh')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigate && onNavigate('historical_analytics')}
            >
              {t('operationalAnalytics.viewHistoricalBtn')} <ArrowRight className="w-3.5 h-3.5 ml-1 inline" />
            </Button>
          </div>
        }
      />

      {/* Critical Data Separation Notice */}
      <Notice variant="info" title={t('operationalAnalytics.disclosureTitle')}>
        {t('operationalAnalytics.disclosureBody')}
      </Notice>

      {error && (
        <Notice variant="danger" title={t('common.unavailable')}>
          {error}
        </Notice>
      )}

      {/* High-Level Operational StatCards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={t('operationalAnalytics.activeBacklog')}
          value={data?.total_active || 0}
          context={t('operationalAnalytics.activeBacklog')}
          trend={t('common.online')}
          icon={Clock}
        />
        <StatCard
          label={t('operationalAnalytics.overdueSla')}
          value={data?.overdue_count || 0}
          context={t('operationalAnalytics.slaCardSubtitle')}
          trend={data?.overdue_count > 0 ? t('common.required') : t('common.online')}
          icon={AlertTriangle}
        />
        <StatCard
          label={t('operationalAnalytics.awaitingVerification')}
          value={data?.pending_verification_count || 0}
          context={t('operationalAnalytics.awaitingVerification')}
          trend={t('operationalAnalytics.awaitingVerification')}
          icon={CheckCircle2}
        />
        <StatCard
          label={t('operationalAnalytics.verifiedClosed')}
          value={data?.closed_count || 0}
          context={t('operationalAnalytics.verifiedClosed')}
          trend={t('operationalAnalytics.verifiedClosed')}
          icon={ShieldCheck}
        />
      </div>

      {/* SLA Overdue / At-Risk Detection Card */}
      <Card
        title={t('operationalAnalytics.slaCardTitle')}
        subtitle={t('operationalAnalytics.slaCardSubtitle')}
      >
        {loading ? (
          <div className="py-8 text-center text-xs text-[#68716A]">{t('common.loading')}</div>
        ) : overdueCases.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#367454] bg-[#367454]/5 rounded border border-[#367454]/20">
            {t('operationalAnalytics.slaEmpty')}
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DCDDD4] bg-[#ECEAE2]/60 text-[#68716A]">
                  <th className="px-5 py-3 font-semibold">Reference</th>
                  <th className="px-3 py-3 font-semibold">Issue Category</th>
                  <th className="px-3 py-3 font-semibold">Borough</th>
                  <th className="px-3 py-3 font-semibold">Assigned Dept</th>
                  <th className="px-3 py-3 font-semibold">Predicted Time</th>
                  <th className="px-3 py-3 font-semibold">Elapsed Time</th>
                  <th className="px-5 py-3 font-semibold text-right">Overdue Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {overdueCases.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F5F3ED]/80 transition-colors">
                    <td className="px-5 py-3 font-mono font-semibold text-[#254A40]">
                      <button
                        onClick={() => onNavigate && onNavigate('track', item.reference_no)}
                        className="hover:underline text-left"
                      >
                        {item.reference_no}
                      </button>
                    </td>
                    <td className="px-3 py-3 font-medium text-[#252C29]">
                      {item.problem}
                    </td>
                    <td className="px-3 py-3 text-[#68716A]">
                      {item.borough}
                    </td>
                    <td className="px-3 py-3 font-semibold text-[#252C29]">
                      {item.assigned_department}
                    </td>
                    <td className="px-3 py-3 font-mono text-[#68716A]">
                      ~{item.predicted_duration_hours} hrs
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold text-[#B4483E]">
                      {item.elapsed_hours} hrs
                    </td>
                    <td className="px-5 py-3 text-right">
                      <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#B4483E]/15 text-[#B4483E]">
                        +{item.overdue_hours} hrs late
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Department Workload & Distribution */}
      <Card
        title="Department Caseload & Distribution"
        subtitle="Operational complaint distribution across municipal service departments"
      >
        {deptStats.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#68716A]">No departmental complaint activity recorded.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {deptStats.map((ds) => (
              <div key={ds.assigned_department} className="p-3 bg-[#ECEAE2]/40 rounded-lg border border-[#DCDDD4] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-xs text-[#252C29] flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-[#254A40]" />
                    {ds.assigned_department}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-[#254A40] bg-white px-1.5 py-0.5 rounded border border-[#DCDDD4]">
                    {ds.total_cases} total
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-[#68716A] pt-1 border-t border-[#DCDDD4]/60">
                  <span>Active Backlog: <strong className="text-[#252C29]">{ds.active_backlog}</strong></span>
                  <span>Closed: <strong className="text-[#367454]">{ds.closed_cases}</strong></span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Predicted vs Actual Resolution Benchmarks on Closed Cases */}
      <Card
        title="AI Predicted vs. Actual Turnaround Telemetry"
        subtitle="Model accuracy tracking on verified completed platform complaints"
      >
        {loading ? (
          <div className="py-8 text-center text-xs text-[#68716A]">Loading prediction telemetry...</div>
        ) : closedComparisons.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#68716A]">
            No verified closed cases recorded yet. Performance telemetry will populate as administrative staff verify and close tickets.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DCDDD4] bg-[#ECEAE2]/60 text-[#68716A]">
                  <th className="px-5 py-3 font-semibold">Reference</th>
                  <th className="px-3 py-3 font-semibold">Issue Category</th>
                  <th className="px-3 py-3 font-semibold">LightGBM Estimated</th>
                  <th className="px-3 py-3 font-semibold">Actual Time to Close</th>
                  <th className="px-5 py-3 font-semibold text-right">Variance & Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {closedComparisons.map((c, idx) => {
                  const variance = Math.abs(c.actual_resolution_hours - c.predicted_duration_hours);
                  return (
                    <tr key={idx} className="hover:bg-[#F5F3ED]/80 transition-colors">
                      <td className="px-5 py-3 font-mono font-semibold text-[#254A40]">
                        <button
                          onClick={() => onNavigate && onNavigate('track', c.reference_no)}
                          className="hover:underline text-left"
                        >
                          {c.reference_no}
                        </button>
                      </td>
                      <td className="px-3 py-3 font-medium text-[#252C29]">
                        {c.problem}
                      </td>
                      <td className="px-3 py-3 font-mono text-[#68716A]">
                        {c.predicted_duration_hours ? c.predicted_duration_hours.toFixed(1) : '—'} hrs
                      </td>
                      <td className="px-3 py-3 font-mono font-semibold text-[#254A40]">
                        {c.actual_resolution_hours !== null ? c.actual_resolution_hours.toFixed(1) : '—'} hrs
                      </td>
                      <td className="px-5 py-3 text-right">
                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[#254A40]/10 text-[#254A40]">
                          ±{variance.toFixed(1)} hrs variance
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
