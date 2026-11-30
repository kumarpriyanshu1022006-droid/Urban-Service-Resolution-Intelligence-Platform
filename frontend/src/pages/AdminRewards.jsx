import React, { useState, useEffect, useCallback } from 'react';
import {
  Award,
  Sliders,
  Trophy,
  AlertTriangle,
  FileCheck2,
  History,
  RefreshCw,
  Download,
  CheckCircle2
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchAdminRewardConfig,
  updateAdminRewardConfig,
  fetchAdminRewardTransactions,
  createAdminManualAdjustment,
  fetchAdminSuspiciousAccounts,
  resolveAdminSuspiciousAccount,
  fetchAdminBadges,
  updateAdminBadge,
  fetchAdminLeaderboardInsights,
  fetchAdminRecognitions,
  createAdminRecognition,
  updateAdminRecognitionStatus,
  downloadRecognitionCertificate
} from '../services/api';
import { useLanguage } from '../i18n';

export default function AdminRewards() {
  const { t } = useLanguage();
  const ADMIN_TABS = [
    { id: 'overview', label: t('adminRewards.tabs.overview'), icon: Award },
    { id: 'config', label: t('adminRewards.tabs.config'), icon: Sliders },
    { id: 'insights', label: t('citizenRewards.tabs.leaderboards'), icon: Trophy },
    { id: 'suspicious', label: t('adminRewards.tabs.suspicious'), icon: AlertTriangle },
    { id: 'recognition', label: t('adminRewards.tabs.recognitions'), icon: FileCheck2 },
    { id: 'certificates', label: t('citizenRewards.certificatesTitle'), icon: History }
  ];
  const [activeTab, setActiveTab] = useState('overview');
  const [config, setConfig] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [suspicious, setSuspicious] = useState([]);
  const [badges, setBadges] = useState([]);
  const [insights, setInsights] = useState(null);
  const [recognitions, setRecognitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Manual Adjustment Form
  const [adjCitizenId, setAdjCitizenId] = useState('');
  const [adjPoints, setAdjPoints] = useState('10');
  const [adjReason, setAdjReason] = useState('');
  const [submittingAdj, setSubmittingAdj] = useState(false);

  // Nomination Form
  const [nomCitizenId, setNomCitizenId] = useState('');
  const [nomScope, setNomScope] = useState('CITY');
  const [nomWard, setNomWard] = useState('');
  const [nomPeriod, setNomPeriod] = useState('ALL_TIME');
  const [nomCertType, setNomCertType] = useState('PLATFORM_PARTICIPATION');
  const [nomAuthority, setNomAuthority] = useState('Urban Service Resolution Platform');
  const [nomNotes, setNomNotes] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [cfgRes, txRes, susRes, bdgRes, insRes, recRes] = await Promise.all([
      fetchAdminRewardConfig(),
      fetchAdminRewardTransactions({ page: 1, limit: 25 }),
      fetchAdminSuspiciousAccounts(),
      fetchAdminBadges(),
      fetchAdminLeaderboardInsights('ALL_TIME'),
      fetchAdminRecognitions()
    ]);

    if (cfgRes.success) setConfig(cfgRes.data);
    if (txRes.success) setTransactions(txRes.data?.transactions || []);
    if (susRes.success) setSuspicious(susRes.data?.accounts || []);
    if (bdgRes.success) setBadges(bdgRes.data?.badges || []);
    if (insRes.success) setInsights(insRes.data);
    if (recRes.success) setRecognitions(recRes.data?.recognitions || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    if (!config) return;
    setError(null);
    setSuccessMsg(null);
    const res = await updateAdminRewardConfig({
      ...config,
      city_leaderboard_enabled: Boolean(config.city_leaderboard_enabled),
      ward_leaderboard_enabled: Boolean(config.ward_leaderboard_enabled)
    });
    if (res.success) {
      setConfig(res.data.config);
      setSuccessMsg('Reward scoring rules and level thresholds updated.');
    } else {
      setError(res.error || 'Failed to update reward configuration.');
    }
  };

  const handleManualAdjustment = async (e) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!adjCitizenId || !adjReason.trim() || adjReason.trim().length < 5) {
      setError('Valid Citizen ID and detailed reason (min 5 chars) are required.');
      return;
    }
    setSubmittingAdj(true);
    const res = await createAdminManualAdjustment({
      citizen_id: Number(adjCitizenId),
      points: Number(adjPoints),
      reason: adjReason.trim()
    });
    if (res.success) {
      setSuccessMsg(`Audited manual adjustment recorded for citizen #${adjCitizenId}.`);
      setAdjReason('');
      loadAll();
    } else {
      setError(res.error || 'Manual adjustment failed.');
    }
    setSubmittingAdj(false);
  };

  const handleCreateNomination = async (e) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const res = await createAdminRecognition({
      citizen_id: Number(nomCitizenId),
      scope: nomScope,
      ward: nomScope === 'WARD' ? nomWard : undefined,
      period: nomPeriod,
      certificate_type: nomCertType,
      issuing_authority: nomAuthority.trim() || 'Urban Service Resolution Platform',
      decision_notes: nomNotes.trim() || undefined
    });
    if (res.success) {
      setSuccessMsg(`Citizen #${nomCitizenId} shortlisted (${res.data.certificate_no}).`);
      setNomNotes('');
      loadAll();
    } else {
      setError(res.error || 'Failed to shortlist citizen.');
    }
  };

  const handleTransitionRecognition = async (awardId, nextStatus) => {
    setError(null);
    setSuccessMsg(null);
    const res = await updateAdminRecognitionStatus(awardId, { status: nextStatus });
    if (res.success) {
      setSuccessMsg(`Recognition ${res.data.certificate_no} updated to ${nextStatus}.`);
      loadAll();
    } else {
      setError(res.error || 'Status transition failed.');
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        index="07"
        title="Rewards Management & Municipal Recognition"
        subtitle="Configure scoring policies, audit reward ledgers, review flagged activity, and approve civic recognition certificates."
        action={
          <Button size="sm" variant="outline" onClick={loadAll}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh Data
          </Button>
        }
      />

      {error && <Notice variant="danger" title="Governance Error">{error}</Notice>}
      {successMsg && <Notice variant="success" title="Action Completed">{successMsg}</Notice>}

      <div className="flex flex-wrap gap-2 border-b border-[var(--rule)] pb-3">
        {ADMIN_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-[2px] text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--survey-green)] text-white'
                  : 'bg-[var(--sheet)] border border-[var(--rule)] text-[var(--ink)] hover:bg-[var(--paper)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.id === 'suspicious' && suspicious.length > 0 && (
                <span className="bg-[#B5452B] text-white px-1.5 rounded-[2px] font-mono text-[10px] font-bold">{suspicious.length}</span>
              )}
            </button>
          );
        })}
      </div>

      {loading && !config ? (
        <div className="py-12 text-center text-xs text-[var(--ink-2)]">Loading rewards governance console...</div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card title="Audited Manual Point Adjustment" subtitle="Every adjustment is recorded in the immutable ledger" className="lg:col-span-1">
                <form onSubmit={handleManualAdjustment} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--ink)]">Citizen ID</label>
                    <input
                      type="number"
                      value={adjCitizenId}
                      onChange={(e) => setAdjCitizenId(e.target.value)}
                      placeholder="e.g. 4"
                      className="w-full px-2.5 py-1.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] text-[var(--ink)]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--ink)]">Points (+/-)</label>
                    <input
                      type="number"
                      value={adjPoints}
                      onChange={(e) => setAdjPoints(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] text-[var(--ink)]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[var(--ink)]">Mandatory Audit Reason</label>
                    <textarea
                      rows={3}
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="Document justification for manual adjustment..."
                      className="w-full px-2.5 py-1.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] text-[var(--ink)]"
                      required
                    />
                  </div>
                  <Button size="sm" variant="primary" type="submit" disabled={submittingAdj}>
                    {submittingAdj ? 'Recording...' : 'Apply Audited Adjustment'}
                  </Button>
                </form>
              </Card>

              <Card title="Recent Global Reward Ledger" subtitle="Latest system awards, reversals, and manual adjustments" className="lg:col-span-2">
                {transactions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--ink-2)]">No reward ledger entries yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Ref</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Citizen</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Event</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Status</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEAE2]">
                        {transactions.map((t) => (
                          <tr key={t.id}>
                            <td className="py-2 px-2 font-mono text-[11px]">{t.transaction_ref}</td>
                            <td className="py-2 px-2">{t.citizen_name} (#{t.citizen_id})</td>
                            <td className="py-2 px-2">
                              <div className="font-medium">{t.event_type}</div>
                              <div className="text-[10px] text-[#68716A] truncate max-w-[220px]">{t.reason}</div>
                            </td>
                            <td className="py-2 px-2">{t.status}</td>
                            <td className={`py-2 px-2 text-right font-mono font-bold ${t.points < 0 ? 'text-[#B4483E]' : 'text-[#254A40]'}`}>
                              {t.points > 0 ? `+${t.points}` : t.points}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === 'config' && config && (
            <div className="space-y-6">
              <Card title="Scoring & Level Threshold Configuration" subtitle="Changes apply prospectively to new reward events">
                <form onSubmit={handleSaveConfig} className="space-y-4 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      ['pending_submission_points', 'Submission Pending'],
                      ['verified_closure_points', 'Verified Closure'],
                      ['useful_evidence_points', 'Useful Evidence'],
                      ['unique_issue_bonus_points', 'Unique Issue Bonus']
                    ].map(([key, label]) => (
                      <div key={key}>
                        <label className="block font-semibold mb-1">{label}</label>
                        <input
                          type="number"
                          min={0}
                          value={config[key]}
                          onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
                          className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-[#ECEAE2]">
                    {[
                      ['bronze_min', 'Bronze Min'],
                      ['silver_min', 'Silver Min'],
                      ['gold_min', 'Gold Min'],
                      ['platinum_min', 'Platinum Min'],
                      ['diamond_min', 'Diamond Min']
                    ].map(([key, label]) => (
                      <div key={key}>
                        <label className="block font-semibold mb-1">{label}</label>
                        <input
                          type="number"
                          min={0}
                          value={config[key]}
                          onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
                          className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-6 pt-2 border-t border-[#ECEAE2]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(config.city_leaderboard_enabled)}
                        onChange={(e) => setConfig({ ...config, city_leaderboard_enabled: e.target.checked })}
                      />
                      <span>Enable Public City-Wise Leaderboard</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(config.ward_leaderboard_enabled)}
                        onChange={(e) => setConfig({ ...config, ward_leaderboard_enabled: e.target.checked })}
                      />
                      <span>Enable Public Ward-Wise Leaderboard</span>
                    </label>
                  </div>

                  <Button size="sm" variant="primary" type="submit">Save Configuration</Button>
                </form>
              </Card>

              <Card title="Achievement Badges Management" subtitle="Enable or disable civic badges">
                <div className="divide-y divide-[#ECEAE2] text-xs">
                  {badges.map((b) => (
                    <div key={b.id} className="py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-semibold text-[#252C29]">{b.name}</span>
                        <span className="ml-2 text-[11px] text-[#68716A]">({b.awarded_count} awarded)</span>
                        <p className="text-[11px] text-[#68716A]">{b.description}</p>
                      </div>
                      <Button
                        size="xs"
                        variant={b.is_enabled ? 'outline' : 'primary'}
                        onClick={async () => {
                          await updateAdminBadge(b.id, { is_enabled: !b.is_enabled });
                          loadAll();
                        }}
                      >
                        {b.is_enabled ? 'Disable' : 'Enable'}
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {activeTab === 'insights' && insights && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card title="Ward-Wise Contribution Summary" subtitle={`Period: ${insights.period_key}`}>
                {insights.ward_summary?.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--ink-2)]">No approved contributions yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Ward</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Contributors</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Verified</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--rule)]">
                        {insights.ward_summary.map((w) => (
                          <tr key={w.ward}>
                            <td className="py-2 px-2 font-semibold">{w.ward}</td>
                            <td className="py-2 px-2 text-right font-mono">{w.contributors}</td>
                            <td className="py-2 px-2 text-right font-mono">{w.verified_contributions}</td>
                            <td className="py-2 px-2 text-right font-mono font-bold text-[var(--survey-green)]">{w.total_points}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card title="Top City Contributors" subtitle="Admin oversight view">
                {insights.top_city_contributors?.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--ink-2)]">No ranked contributors yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Rank</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Citizen</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Ward</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--rule)]">
                        {insights.top_city_contributors.map((c) => (
                          <tr key={c.rank}>
                            <td className="py-2 px-2 font-mono font-bold">#{c.rank}</td>
                            <td className="py-2 px-2">{c.display_name} (#{c.citizen_id})</td>
                            <td className="py-2 px-2">{c.ward || '—'}</td>
                            <td className="py-2 px-2 text-right font-mono font-bold text-[var(--survey-green)]">{c.points}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === 'suspicious' && (
            <Card title="Suspicious Contribution & Reversal Review" subtitle="Manual review queue — never auto-accuses citizens reporting legitimate distinct issues">
              {suspicious.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#68716A]">
                  <CheckCircle2 className="w-6 h-6 text-[#367454] mx-auto mb-2" />
                  No suspicious reward accounts flagged for review.
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  {suspicious.map((s) => (
                    <div key={s.citizen_id} className="p-4 border border-[#B4483E]/30 bg-[#B4483E]/5 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <div className="font-bold text-[#252C29]">{s.full_name} (Citizen #{s.citizen_id})</div>
                        <div className="text-[#B4483E] mt-0.5">Flag Reason: {s.suspicious_reason}</div>
                        <div className="text-[11px] text-[#68716A] mt-0.5">
                          Reversed Txns: {s.reversed_count} • Available Points: {s.available_points}
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={async () => {
                          await resolveAdminSuspiciousAccount(s.citizen_id, 'Reviewed by Admin');
                          loadAll();
                        }}
                      >
                        Mark Reviewed & Clear Flag
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {activeTab === 'recognition' && (
            <div className="space-y-6">
              <Notice variant="info" title="Recognition Governance Policy">
                Platform participation certificates do not imply official municipal partnership or monetary incentives. Official Municipal certificates require explicit approval by the authorized municipal body.
              </Notice>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card title="Shortlist Citizen for Recognition" subtitle="Select city or ward contributor">
                  <form onSubmit={handleCreateNomination} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">Citizen ID</label>
                      <input
                        type="number"
                        value={nomCitizenId}
                        onChange={(e) => setNomCitizenId(e.target.value)}
                        placeholder="e.g. 4"
                        className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                        required
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-semibold mb-1">Scope</label>
                        <select value={nomScope} onChange={(e) => setNomScope(e.target.value)} className="w-full px-2 py-1.5 border border-[#DCDDD4] rounded bg-white">
                          <option value="CITY">City-Wise</option>
                          <option value="WARD">Ward-Wise</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Period</label>
                        <select value={nomPeriod} onChange={(e) => setNomPeriod(e.target.value)} className="w-full px-2 py-1.5 border border-[#DCDDD4] rounded bg-white">
                          <option value="ALL_TIME">All Time</option>
                          <option value="MONTHLY">Monthly</option>
                          <option value="QUARTERLY">Quarterly</option>
                          <option value="YEARLY">Yearly</option>
                        </select>
                      </div>
                    </div>
                    {nomScope === 'WARD' && (
                      <div>
                        <label className="block font-semibold mb-1">Verified Ward</label>
                        <input
                          type="text"
                          value={nomWard}
                          onChange={(e) => setNomWard(e.target.value)}
                          placeholder="e.g. WARD-01"
                          className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                          required
                        />
                      </div>
                    )}
                    <div>
                      <label className="block font-semibold mb-1">Certificate Type</label>
                      <select value={nomCertType} onChange={(e) => setNomCertType(e.target.value)} className="w-full px-2 py-1.5 border border-[#DCDDD4] rounded bg-white">
                        <option value="PLATFORM_PARTICIPATION">Platform Participation</option>
                        <option value="OFFICIAL_MUNICIPAL">Official Municipal (Requires Auth)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Issuing Authority</label>
                      <input
                        type="text"
                        value={nomAuthority}
                        onChange={(e) => setNomAuthority(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Notes</label>
                      <input
                        type="text"
                        value={nomNotes}
                        onChange={(e) => setNomNotes(e.target.value)}
                        placeholder="Optional nomination rationale"
                        className="w-full px-2.5 py-1.5 border border-[#DCDDD4] rounded bg-white"
                      />
                    </div>
                    <Button size="sm" variant="primary" type="submit">Shortlist Citizen</Button>
                  </form>
                </Card>

                <Card title="Recognition Approval Workflow" subtitle="Shortlisted → Under Review → Approved → Issued" className="lg:col-span-2">
                  {recognitions.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#68716A]">No recognition nominations yet.</div>
                  ) : (
                    <div className="space-y-3 text-xs">
                      {recognitions.map((r) => (
                        <div key={r.id} className="p-3.5 border border-[#DCDDD4] rounded-lg space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono font-bold text-[#254A40]">{r.certificate_no}</span>
                              <span className="ml-2 font-semibold">{r.display_name} (#{r.citizen_id})</span>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-[#ECEAE2] text-[10px] font-bold">{r.status}</span>
                          </div>
                          <div className="text-[11px] text-[#68716A]">
                            {r.scope} • {r.ward ? `${r.ward}, ` : ''}{r.city} • {r.period_key} • {r.points_at_nomination} pts • {r.certificate_type}
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {r.status === 'Shortlisted' && (
                              <Button size="xs" variant="outline" onClick={() => handleTransitionRecognition(r.id, 'Under Review')}>
                                Move to Review
                              </Button>
                            )}
                            {['Shortlisted', 'Under Review'].includes(r.status) && (
                              <>
                                <Button size="xs" variant="primary" onClick={() => handleTransitionRecognition(r.id, 'Approved')}>
                                  Approve
                                </Button>
                                <Button size="xs" variant="danger" onClick={() => handleTransitionRecognition(r.id, 'Rejected')}>
                                  Reject
                                </Button>
                              </>
                            )}
                            {r.status === 'Approved' && (
                              <Button size="xs" variant="primary" onClick={() => handleTransitionRecognition(r.id, 'Issued')}>
                                Issue Certificate
                              </Button>
                            )}
                            {r.status === 'Issued' && (
                              <Button size="xs" variant="outline" onClick={() => downloadRecognitionCertificate(r.certificate_no)}>
                                <Download className="w-3 h-3 mr-1" /> Download
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}

          {activeTab === 'certificates' && (
            <Card title="Certificate History" subtitle="Issued and reviewed civic recognition certificates">
              {recognitions.filter((r) => r.status === 'Issued' || r.status === 'Approved' || r.status === 'Rejected').length === 0 ? (
                <div className="py-10 text-center text-xs text-[#68716A]">No reviewed or issued certificates yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#DCDDD4] text-[#68716A]">
                        <th className="py-2 px-2">Certificate No</th>
                        <th className="py-2 px-2">Citizen</th>
                        <th className="py-2 px-2">Scope / Period</th>
                        <th className="py-2 px-2">Type</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECEAE2]">
                      {recognitions.filter((r) => ['Issued', 'Approved', 'Rejected'].includes(r.status)).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-2 font-mono font-bold text-[#254A40]">{r.certificate_no}</td>
                          <td className="py-2 px-2">{r.display_name} (#{r.citizen_id})</td>
                          <td className="py-2 px-2">{r.scope} ({r.ward || r.city}) • {r.period_key}</td>
                          <td className="py-2 px-2">{r.certificate_type}</td>
                          <td className="py-2 px-2">{r.status}</td>
                          <td className="py-2 px-2 text-right">
                            {r.status === 'Issued' ? (
                              <Button size="xs" variant="outline" onClick={() => downloadRecognitionCertificate(r.certificate_no)}>
                                <Download className="w-3 h-3 mr-1" /> Download
                              </Button>
                            ) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
