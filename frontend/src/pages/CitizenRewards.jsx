import React, { useState, useEffect, useCallback } from 'react';
import {
  Award,
  Trophy,
  Medal,
  History,
  FileCheck2,
  Shield,
  RefreshCw,
  Download,
  CheckCircle2,
  MapPin
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip
} from 'recharts';
import Card from '../components/ui/Card';
import StatCard from '../components/ui/StatCard';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import Avatar from '../components/ui/Avatar';
import RankBadge from '../components/ui/RankBadge';
import ProgressBar from '../components/ui/ProgressBar';
import BadgeTile from '../components/ui/BadgeTile';
import {
  fetchMyRewardAccount,
  updateMyRewardPrivacy,
  fetchMyPointsHistory,
  fetchMyRecognitions,
  fetchLeaderboardPeriods,
  fetchDualLeaderboard,
  downloadRecognitionCertificate
} from '../services/api';
import { useLanguage } from '../i18n';

export default function CitizenRewards() {
  const { t } = useLanguage();
  const TABS = [
    { id: 'overview', label: t('citizenRewards.tabs.overview'), icon: Award },
    { id: 'city_lb', label: t('citizenRewards.cityLeaderboard'), icon: Trophy },
    { id: 'ward_lb', label: t('citizenRewards.wardLeaderboard'), icon: MapPin },
    { id: 'badges', label: t('citizenRewards.badgesTitle'), icon: Medal },
    { id: 'history', label: t('citizenRewards.tabs.history'), icon: History },
    { id: 'recognition', label: t('citizenRewards.tabs.certificates'), icon: FileCheck2 }
  ];
  const [activeTab, setActiveTab] = useState('overview');
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Privacy state (opt-in by default)
  const [consent, setConsent] = useState(false);
  const [aliasInput, setAliasInput] = useState('');
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  // Leaderboard state
  const [meta, setMeta] = useState({ periods: ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'ALL_TIME'], cities: [], wards: [], categories: [] });
  const [lbPeriod, setLbPeriod] = useState('ALL_TIME');
  const [lbCity, setLbCity] = useState('');
  const [lbWard, setLbWard] = useState('');
  const [lbCategory, setLbCategory] = useState('ALL');
  const [lbData, setLbData] = useState(null);
  const [lbLoading, setLbLoading] = useState(false);

  // History state
  const [historyStatus, setHistoryStatus] = useState('');
  const [historyData, setHistoryData] = useState({ transactions: [], total: 0, page: 1 });
  const [historyPage, setHistoryPage] = useState(1);

  // Recognition state
  const [recognitions, setRecognitions] = useState([]);

  const loadAccount = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [accRes, metaRes, recRes] = await Promise.all([
      fetchMyRewardAccount(),
      fetchLeaderboardPeriods(),
      fetchMyRecognitions()
    ]);

    if (accRes.success && accRes.data) {
      setAccount(accRes.data);
      setConsent(Boolean(accRes.data.leaderboard_consent));
      setAliasInput(accRes.data.public_alias || '');
      if (accRes.data.city) {
        setLbCity((prev) => prev || accRes.data.city);
      }
      if (accRes.data.ward) {
        setLbWard((prev) => prev || accRes.data.ward);
      }
    } else {
      setError(accRes.error || 'Failed to load civic rewards account.');
    }

    if (metaRes.success && metaRes.data) {
      setMeta(metaRes.data);
    }
    if (recRes.success && recRes.data) {
      setRecognitions(recRes.data.recognitions || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAccount();
  }, [loadAccount]);

  const loadLeaderboard = useCallback(async (scope) => {
    setLbLoading(true);
    const res = await fetchDualLeaderboard({
      scope,
      period: lbPeriod,
      city: scope === 'CITY' ? lbCity || undefined : undefined,
      ward: scope === 'WARD' ? lbWard || undefined : undefined,
      category: lbCategory !== 'ALL' ? lbCategory : undefined,
      page: 1,
      limit: 20
    });
    if (res.success) {
      setLbData(res.data);
    } else {
      setError(res.error || 'Failed to load leaderboard.');
    }
    setLbLoading(false);
  }, [lbPeriod, lbCity, lbWard, lbCategory]);

  useEffect(() => {
    if (activeTab === 'city_lb') {
      loadLeaderboard('CITY');
    } else if (activeTab === 'ward_lb') {
      loadLeaderboard('WARD');
    }
  }, [activeTab, loadLeaderboard]);

  const loadHistory = useCallback(async () => {
    const res = await fetchMyPointsHistory({
      status: historyStatus || undefined,
      page: historyPage,
      limit: 15
    });
    if (res.success && res.data) {
      setHistoryData(res.data);
    }
  }, [historyStatus, historyPage]);

  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory();
    }
  }, [activeTab, loadHistory]);

  const handleSavePrivacy = async (e) => {
    e.preventDefault();
    setSavingPrivacy(true);
    setSuccessMsg(null);
    const res = await updateMyRewardPrivacy({
      leaderboard_consent: consent,
      public_alias: aliasInput.trim() || null
    });
    if (res.success) {
      setSuccessMsg('Leaderboard privacy and display alias updated.');
      loadAccount();
    } else {
      setError(res.error || 'Failed to update privacy settings.');
    }
    setSavingPrivacy(false);
  };

  const renderLeaderboardView = (scope) => {
    const entries = lbData?.entries || [];
    const topThree = entries.slice(0, 3);

    return (
      <div className="space-y-4">
        <Card
          title={scope === 'CITY' ? `${t('citizenRewards.cityLeaderboard')} (${lbData?.city || t('citizenRewards.cityLabel')})` : `${t('citizenRewards.wardLeaderboard')} (${lbData?.ward || t('citizenRewards.wardLabel')})`}
          subtitle={t('citizenRewards.subtitle')}
          headerAction={
            <div className="flex flex-wrap items-center gap-2">
              {scope === 'CITY' && (
                <select
                  value={lbCity}
                  onChange={(e) => setLbCity(e.target.value)}
                  className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29]"
                >
                  <option value="">Select City</option>
                  {(meta.cities || []).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}
              {scope === 'WARD' && (
                <select
                  value={lbWard}
                  onChange={(e) => setLbWard(e.target.value)}
                  className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29]"
                >
                  <option value="">Select Ward</option>
                  {(meta.wards || []).map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              )}
              <select
                value={lbPeriod}
                onChange={(e) => setLbPeriod(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[2px] text-[var(--ink)]"
              >
                {(meta.periods || []).map((p) => (
                  <option key={p} value={p}>{p.replace('_', ' ')}</option>
                ))}
              </select>
              <select
                value={lbCategory}
                onChange={(e) => setLbCategory(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[2px] text-[var(--ink)]"
              >
                <option value="ALL">All Categories</option>
                {(meta.categories || []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          }
        >
          {lbLoading ? (
            <div className="py-12 text-center text-xs text-[var(--ink-2)]">Loading leaderboard rankings...</div>
          ) : lbData?.enabled === false ? (
            <Notice variant="warning" title="Leaderboard Disabled">
              This leaderboard is currently disabled by platform administration.
            </Notice>
          ) : lbData?.city_status === 'NEEDS_VERIFICATION' ? (
            <Notice variant="info" title="City Jurisdiction Unavailable">
              {lbData.message || 'Your city jurisdiction is not yet verified. Select a verified city above or submit a complaint with verified GPS coordinates.'}
            </Notice>
          ) : lbData?.ward_status === 'NEEDS_VERIFICATION' ? (
            <Notice variant="info" title="Ward Mapping Unavailable">
              {lbData.message || 'Your ward is not yet verified. Select a ward above or submit a verified complaint within an eligible NYC ward.'}
            </Notice>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--ink-2)]">
              No verified reward contributions recorded for this period and filter yet.
            </div>
          ) : (
            <div className="space-y-5">
              {/* Top 3 Podium */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {topThree.map((item) => (
                  <div
                    key={item.rank}
                    className={`p-4 rounded-[4px] border survey-podium-rise ${
                      item.rank === 1
                        ? 'bg-[var(--medal-gold-bg)] border-[var(--medal-gold)]/50'
                        : item.rank === 2
                        ? 'bg-[var(--medal-silver-bg)] border-[var(--medal-silver)]/45'
                        : 'bg-[var(--medal-bronze-bg)] border-[var(--medal-bronze)]/45'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <RankBadge rank={item.rank} points={item.points} />
                      <span className="px-2 py-0.5 rounded-[2px] bg-[var(--sheet)] border border-[var(--rule)] text-[10px] font-mono font-semibold text-[var(--ink)]">
                        {item.level}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 mt-3 min-w-0">
                      <Avatar name={item.display_name} size="sm" />
                      <div className="text-base font-serif font-bold text-[var(--ink)] truncate">
                        {item.display_name} {item.is_current_user && <span className="text-xs font-sans text-[var(--survey-green)]">(You)</span>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[var(--ink-2)] mt-2.5 pt-2 border-t border-[var(--rule)]/60">
                      <span className="font-mono font-bold text-[var(--survey-green)]">{item.points} pts</span>
                      <span className="font-mono">{item.verified_contributions} verified</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* My Rank & Nearby Positions */}
              {lbData?.my_rank && (
                <div className="p-3 bg-[#0F5C4D]/5 border border-[#0F5C4D]/25 rounded-[4px] text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-[var(--survey-green)]">Your Current Position:</strong> Rank #{lbData.my_rank.rank} of {lbData.total} eligible contributors ({lbData.my_rank.points} pts)
                  </div>
                  <div className="text-[11px] font-mono text-[var(--ink-2)]">
                    Tie-breaker: {lbData.tie_breaking_policy}
                  </div>
                </div>
              )}

              {/* Sticky Mobile Rank Bar */}
              {lbData?.my_rank && (
                <div className="sm:hidden sticky bottom-2 z-20 p-3 bg-[var(--night)] text-[#F5F2EB] border border-[#263340] rounded-[4px] shadow-lg flex items-center justify-between text-xs">
                  <span className="font-semibold">{t('citizenUpgrade.yourRankSticky')}</span>
                  <span className="font-mono text-[#A3D9B1] font-bold">
                    #{lbData.my_rank.rank} / {lbData.total} • {lbData.my_rank.points} pts
                  </span>
                </div>
              )}

              {/* Full Ranked List */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold">Rank</th>
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold">Citizen</th>
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold">Level / Badges</th>
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold">{scope === 'CITY' ? 'City' : 'Ward'}</th>
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold text-right">Verified Issues</th>
                      <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wider font-semibold text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rule)]">
                    {entries.map((row) => (
                      <tr key={row.rank} className={row.is_current_user ? 'bg-[#0F5C4D]/10 font-semibold' : 'hover:bg-[var(--paper)]'}>
                        <td className="px-3 py-2.5 font-mono font-bold text-[var(--survey-green)]">#{row.rank}</td>
                        <td className="px-3 py-2.5 text-[var(--ink)]">
                          {row.display_name} {row.is_current_user && <span className="text-[10px] text-[var(--survey-green)] ml-1">(You)</span>}
                        </td>
                        <td className="px-3 py-2.5 text-[var(--ink-2)]">
                          {row.level} • {row.badge_count} badges
                        </td>
                        <td className="px-3 py-2.5 text-[var(--ink-2)]">{scope === 'CITY' ? row.city : (row.ward || '—')}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{row.verified_contributions}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-[var(--survey-green)]">{row.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <SectionHeader
        index="04"
        title={t('citizenRewards.title')}
        subtitle={t('citizenRewards.subtitle')}
        action={
          <Button size="sm" variant="outline" onClick={loadAccount}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> {t('common.refresh')}
          </Button>
        }
      />

      {error && <Notice variant="danger" title="Error">{error}</Notice>}
      {successMsg && <Notice variant="success" title="Updated">{successMsg}</Notice>}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--rule)] pb-3">
        {TABS.map((tab) => {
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
            </button>
          );
        })}
      </div>

      {loading && !account ? (
        <div className="py-12 text-center text-xs text-[var(--ink-2)]">{t('common.loading')}</div>
      ) : (
        <>
          {activeTab === 'overview' && account && (
            <div className="space-y-6">
              {/* Top Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  label={t('citizenRewards.availablePoints')}
                  value={account.available_points}
                  context={`${account.pending_points} ${t('citizenRewards.pendingPoints')}`}
                  trend={account.current_level}
                  icon={Award}
                />
                <StatCard
                  label={t('citizenRewards.cityRank')}
                  value={account.city_rank ? `#${account.city_rank}` : t('citizenRewards.unranked')}
                  context={account.city || t('citizenRewards.needsVerification')}
                  trend={`${account.lifetime_points} ${t('citizenRewards.lifetimePoints')}`}
                  icon={Trophy}
                />
                <StatCard
                  label="Ward Rank"
                  value={account.ward_rank ? `#${account.ward_rank}` : 'Unranked'}
                  context={account.ward || 'Ward needs verification'}
                  trend={account.ward_mapping_status}
                  icon={MapPin}
                />
                <StatCard
                  label="Verified Resolutions"
                  value={account.verified_complaints_count}
                  context={`${account.unique_issues_count} unique civic issues`}
                  trend={`${account.badges?.filter((b) => b.earned).length || 0} badges`}
                  icon={CheckCircle2}
                />
              </div>

              {/* Level Progress + Privacy Settings */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <Card title="Citizen Level Progression" subtitle="Verified lifetime civic contributions" className="lg:col-span-2">
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-serif font-bold text-[var(--survey-green)]">{account.current_level}</span>
                      <span className="font-mono text-[var(--ink-2)]">
                        {account.next_level
                          ? `${account.points_to_next_level} pts to ${account.next_level}`
                          : 'Maximum Level Reached'}
                      </span>
                    </div>
                    <ProgressBar
                      value={account.progress_percent}
                      max={100}
                      label="Citizen Level Progression"
                    />
                    <div className="text-[11px] text-[var(--ink-2)]">
                      Note: Submitted complaints hold pending points until verified and closed by municipal administration. Duplicate or rejected complaints earn no final points.
                    </div>
                  </div>
                </Card>

                <Card title="Leaderboard Privacy" subtitle="Public display consent & alias">
                  <form onSubmit={handleSavePrivacy} className="space-y-3 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                        className="accent-[var(--survey-green)]"
                      />
                      <span className="text-[var(--ink)]">Show me on public leaderboards</span>
                    </label>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--ink-2)] mb-1">
                        Public Display Alias (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={aliasInput}
                        onChange={(e) => setAliasInput(e.target.value)}
                        placeholder={account.display_name}
                        className="w-full px-2.5 py-1.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] text-xs text-[var(--ink)]"
                      />
                    </div>
                    <Button size="xs" variant="primary" type="submit" disabled={savingPrivacy}>
                      <Shield className="w-3 h-3 mr-1" /> {savingPrivacy ? 'Saving...' : 'Save Privacy'}
                    </Button>
                  </form>
                </Card>
              </div>

              {/* Points Ledger Activity Chart (Real Data Only) */}
              <Card title={t('citizenUpgrade.pointsChartTitle')} subtitle="Recent ledger points by transaction">
                {(!account.recent_transactions || account.recent_transactions.length === 0) ? (
                  <div className="py-6 text-center text-xs text-[var(--ink-2)]">
                    {t('citizenUpgrade.pointsChartEmpty')}
                  </div>
                ) : (
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={[...account.recent_transactions].reverse().map((tx) => ({
                          label: tx.created_at ? tx.created_at.slice(5, 10) : tx.transaction_ref,
                          points: tx.points,
                        }))}
                        margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                      >
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4A5560' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#4A5560' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FBFAF6',
                            border: '1px solid #D9D3C5',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="points" fill="#0F5C4D" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              {/* Recent Transactions */}
              <Card
                title="Recent Reward Transactions"
                subtitle="Latest immutable ledger entries"
                headerAction={
                  <Button size="xs" variant="ghost" onClick={() => setActiveTab('history')}>
                    View Full Ledger
                  </Button>
                }
              >
                {account.recent_transactions?.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--ink-2)]">
                    No reward transactions yet. Submit a valid civic complaint to begin earning pending points.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Ref</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Event</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Complaint</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Status</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--rule)]">
                        {account.recent_transactions.map((tx) => (
                          <tr key={tx.transaction_ref}>
                            <td className="py-2 px-2 font-mono text-[11px]">{tx.transaction_ref}</td>
                            <td className="py-2 px-2">
                              <div className="font-medium text-[var(--ink)]">{tx.reason}</div>
                              <div className="text-[10px] font-mono text-[var(--ink-2)]">{tx.created_at}</div>
                            </td>
                            <td className="py-2 px-2 font-mono">{tx.complaint_reference || '—'}</td>
                            <td className="py-2 px-2">
                              <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-mono font-semibold ${
                                tx.status === 'APPROVED'
                                  ? 'bg-[#2E7D4F]/15 text-[#2E7D4F]'
                                  : tx.status === 'PENDING'
                                  ? 'bg-[#B97A0B]/15 text-[#8B5A06]'
                                  : 'bg-[#B5452B]/15 text-[#B5452B]'
                              }`}>
                                {tx.status}
                              </span>
                            </td>
                            <td className={`py-2 px-2 text-right font-mono font-bold ${tx.points < 0 ? 'text-[#B5452B]' : 'text-[var(--survey-green)]'}`}>
                              {tx.points > 0 ? `+${tx.points}` : tx.points}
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

          {activeTab === 'city_lb' && renderLeaderboardView('CITY')}
          {activeTab === 'ward_lb' && renderLeaderboardView('WARD')}

          {activeTab === 'badges' && account && (
            <Card title={t('citizenRewards.badgesTitle')} subtitle="Earned strictly through verified civic resolutions">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(account.badges || []).map((b) => (
                  <BadgeTile
                    key={b.id}
                    badge={b}
                    verifiedCount={account.verified_complaints_count || 0}
                    unlockedLabel={t('citizenUpgrade.unlocked')}
                    lockedLabel={t('citizenUpgrade.locked')}
                    earnedOnLabel={t('citizenUpgrade.earnedOn')}
                    requiresLabel={t('citizenUpgrade.requiresVerified')}
                  />
                ))}
              </div>
            </Card>
          )}

          {activeTab === 'history' && (
            <Card
              title="Immutable Reward Points Ledger"
              subtitle={`Total records: ${historyData.total}`}
              headerAction={
                <select
                  value={historyStatus}
                  onChange={(e) => {
                    setHistoryStatus(e.target.value);
                    setHistoryPage(1);
                  }}
                  className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[2px]"
                >
                  <option value="">All Statuses</option>
                  <option value="APPROVED">Approved</option>
                  <option value="PENDING">Pending</option>
                  <option value="REVERSED">Reversed</option>
                </select>
              }
            >
              {historyData.transactions?.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--ink-2)]">No transactions match this filter.</div>
              ) : (
                <div className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Transaction</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Event Type</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Complaint</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Reason</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider">Status</th>
                          <th className="py-2 px-2 font-mono text-[11px] uppercase tracking-wider text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--rule)]">
                        {historyData.transactions.map((tx) => (
                          <tr key={tx.transaction_ref}>
                            <td className="py-2 px-2 font-mono text-[11px]">{tx.transaction_ref}</td>
                            <td className="py-2 px-2 font-mono text-[11px]">{tx.event_type}</td>
                            <td className="py-2 px-2 font-mono">{tx.complaint_reference || '—'}</td>
                            <td className="py-2 px-2">{tx.reason}</td>
                            <td className="py-2 px-2 font-mono text-[11px]">{tx.status}</td>
                            <td className={`py-2 px-2 text-right font-mono font-bold ${tx.points < 0 ? 'text-[#B5452B]' : 'text-[var(--survey-green)]'}`}>
                              {tx.points > 0 ? `+${tx.points}` : tx.points}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <Button size="xs" variant="outline" disabled={historyPage <= 1} onClick={() => setHistoryPage((p) => p - 1)}>
                      Previous
                    </Button>
                    <span className="font-mono">Page {historyPage}</span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={historyPage * 15 >= historyData.total}
                      onClick={() => setHistoryPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}

          {activeTab === 'recognition' && (
            <Card
              title="Civic Recognition & Certificates"
              subtitle="Platform participation and authorized municipal recognition history"
            >
              {recognitions.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--ink-2)]">
                  No recognition nominations or certificates yet. Top verified contributors are reviewed periodically by administration.
                </div>
              ) : (
                <div className="space-y-3">
                  {recognitions.map((r) => (
                    <div key={r.certificate_no} className="p-4 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[var(--survey-green)]">{r.certificate_no}</span>
                          <span className="px-2 py-0.5 rounded-[2px] bg-[var(--paper)] border border-[var(--rule)] text-[10px] font-mono font-semibold">{r.status}</span>
                          <span className="px-2 py-0.5 rounded-[2px] bg-[#1F5F7A]/10 text-[#1F5F7A] text-[10px] font-mono">
                            {r.certificate_type === 'OFFICIAL_MUNICIPAL' ? 'Official Municipal' : 'Platform Participation'}
                          </span>
                        </div>
                        <div className="text-[var(--ink)]">
                          <strong>Scope:</strong> {r.scope} ({r.ward ? `${r.ward}, ` : ''}{r.city}) • <strong>Period:</strong> {r.period_key} • <strong>Points:</strong> {r.points_at_nomination}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--ink-2)]">
                          Authority: {r.issuing_authority} {r.issued_at ? `• Issued: ${r.issued_at}` : ''}
                        </div>
                      </div>
                      {r.status === 'Issued' && (
                        <Button size="xs" variant="primary" onClick={() => downloadRecognitionCertificate(r.certificate_no)}>
                          <Download className="w-3.5 h-3.5 mr-1" /> Download Certificate
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
