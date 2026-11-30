import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  PlusCircle,
  ArrowRight,
  RefreshCw,
  Search,
  Award,
  MapPin,
  Shield,
  Lock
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
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import HeaderRule from '../components/ui/SectionHeader';
import Avatar from '../components/ui/Avatar';
import AnimatedCounter from '../components/ui/AnimatedCounter';
import ProgressBar from '../components/ui/ProgressBar';
import RankBadge from '../components/ui/RankBadge';
import BadgeTile from '../components/ui/BadgeTile';
import { SkeletonStatRow, SkeletonList } from '../components/ui/Skeleton';
import { fetchOperationalComplaints, fetchMyRewardAccount } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';

function getTimeGreetingKey() {
  const hr = new Date().getHours();
  if (hr < 12) return 'citizenUpgrade.goodMorning';
  if (hr < 17) return 'citizenUpgrade.goodAfternoon';
  return 'citizenUpgrade.goodEvening';
}

function formatDurationReadable(hours) {
  if (hours === null || hours === undefined || Number.isNaN(Number(hours))) return '—';
  const h = Number(hours);
  if (h >= 24) return `${(h / 24).toFixed(1)}d`;
  return `${h.toFixed(1)}h`;
}

export default function CitizenDashboard({ onNavigate }) {
  const { user } = useAuth();
  const { t, tStatus, tCategory } = useLanguage();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [rewardSummary, setRewardSummary] = useState(null);

  const loadComplaints = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = {};
    if (statusFilter !== 'ALL') params.status = statusFilter;
    if (search.trim()) params.search = search.trim();

    const [res, rewRes] = await Promise.all([
      fetchOperationalComplaints(params),
      fetchMyRewardAccount()
    ]);
    if (res.success && res.data) {
      setComplaints(res.data.complaints || []);
    } else {
      setError(res.error || 'Failed to load your complaints.');
    }
    if (rewRes.success && rewRes.data) {
      setRewardSummary(rewRes.data);
    }
    setLoading(false);
  }, [statusFilter, search]);

  useEffect(() => {
    loadComplaints();
  }, [loadComplaints, user?.id]);

  // Derived real-data metrics
  const totalCount = complaints.length;
  const inProgressCount = complaints.filter((c) => c.status === 'In Progress').length;
  const activeCount = complaints.filter((c) =>
    ['Submitted', 'Under Review', 'Assigned', 'In Progress', 'On Hold'].includes(c.status)
  ).length;
  const resolvedCount = complaints.filter((c) =>
    ['Resolved - Pending Verification', 'Closed'].includes(c.status)
  ).length;
  const closedCount = complaints.filter((c) => c.status === 'Closed').length;
  const resolutionSuccessRate = totalCount > 0 ? Math.round((closedCount / totalCount) * 100) : null;

  const avgResolutionHours = useMemo(() => {
    const closedWithHours = complaints.filter(
      (c) => c.status === 'Closed' && c.actual_resolution_hours !== null && c.actual_resolution_hours !== undefined
    );
    if (closedWithHours.length === 0) return null;
    const sum = closedWithHours.reduce((acc, c) => acc + Number(c.actual_resolution_hours || 0), 0);
    return sum / closedWithHours.length;
  }, [complaints]);

  const closedByCategory = useMemo(() => {
    const map = {};
    complaints
      .filter((c) => c.status === 'Closed')
      .forEach((c) => {
        const key = c.problem || 'Other';
        map[key] = (map[key] || 0) + 1;
      });
    return Object.entries(map)
      .map(([name, count]) => ({ name: tCategory(name), count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [complaints, tCategory]);

  const displayName = user?.full_name || rewardSummary?.display_name || 'Citizen';
  const verifiedCity = rewardSummary?.city;
  const verifiedWard = rewardSummary?.ward;

  return (
    <div className="space-y-6 pb-16 sm:pb-4">
      {/* A. Welcome Header */}
      <div className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <Avatar name={displayName} size="lg" />
          <div className="min-w-0">
            <div className="text-xs font-mono text-[var(--survey-green)]">
              {t(getTimeGreetingKey())}, {displayName}
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-normal text-[var(--ink)] truncate">
              {t('citizenDashboard.title')}
            </h1>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-[var(--ink-2)]">
              {verifiedCity && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] bg-[var(--paper)] px-2 py-0.5 rounded-[2px] border border-[var(--rule)]">
                  <MapPin className="w-3 h-3 text-[var(--survey-green)]" aria-hidden="true" />
                  {verifiedCity}
                </span>
              )}
              {verifiedWard && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] bg-[#0F5C4D]/10 text-[var(--survey-green)] px-2 py-0.5 rounded-[2px] border border-[#0F5C4D]/25">
                  {t('citizenUpgrade.verifiedWardBadge')}: {verifiedWard}
                </span>
              )}
              {!verifiedWard && (
                <span className="text-[11px] text-[var(--ink-2)]">
                  {t('citizenUpgrade.unverifiedWardHint')}
                </span>
              )}
            </div>
          </div>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={() => onNavigate && onNavigate('submit_complaint')}
          className="shrink-0 min-h-[48px] hidden sm:inline-flex"
          icon={PlusCircle}
        >
          {t('citizenDashboard.newComplaint')}
        </Button>
      </div>

      {error && (
        <Notice variant="danger" title={t('common.error')}>
          {error}
        </Notice>
      )}

      {/* B. Performance Overview — Typographic Stat Strip */}
      {loading ? (
        <SkeletonStatRow count={6} />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)]">
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.totalSubmitted')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--ink)] mt-1">
              <AnimatedCounter value={totalCount} />
            </div>
          </div>
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.totalResolved')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--leaf)] mt-1">
              <AnimatedCounter value={resolvedCount} />
            </div>
            <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">
              {t('citizenUpgrade.successRate')}: {resolutionSuccessRate !== null ? `${resolutionSuccessRate}%` : '—'}
            </div>
          </div>
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.totalPending')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--slate-blue)] mt-1">
              <AnimatedCounter value={activeCount} />
            </div>
            <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">
              {t('citizenUpgrade.inProgressCount')}: {inProgressCount}
            </div>
          </div>
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.avgResolution')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--ink)] mt-1 tabular-nums">
              {formatDurationReadable(avgResolutionHours)}
            </div>
          </div>
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.rewardPoints')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--survey-green)] mt-1">
              {rewardSummary ? <AnimatedCounter value={rewardSummary.available_points} /> : '—'}
            </div>
          </div>
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
              {t('citizenUpgrade.currentRank')}
            </div>
            <div className="font-serif text-2xl font-normal text-[var(--ink)] mt-1 tabular-nums">
              {rewardSummary?.city_rank ? `#${rewardSummary.city_rank}` : '—'}
            </div>
            <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">
              {t('citizenUpgrade.wardRankLabel')}: {rewardSummary?.ward_rank ? `#${rewardSummary.ward_rank}` : '—'}
            </div>
          </div>
        </div>
      )}

      {/* 12-Column Primary / Secondary Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Primary Column (8 cols): Complaints List & Community Impact */}
        <div className="lg:col-span-8 space-y-6">
          <Card
            title={t('citizenDashboard.title')}
            subtitle={t('citizenDashboard.subtitle')}
            headerAction={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <input
                    type="text"
                    aria-label={t('citizenDashboard.searchPlaceholder')}
                    placeholder={t('citizenDashboard.searchPlaceholder')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="text-xs pl-7 pr-3 py-1.5 min-h-[36px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                  />
                  <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-2 top-2.5" aria-hidden="true" />
                </div>

                <select
                  aria-label={t('common.status')}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="text-xs px-2.5 py-1.5 min-h-[36px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                >
                  <option value="ALL">{t('citizenDashboard.filterAll')}</option>
                  <option value="Submitted">{tStatus('Submitted')}</option>
                  <option value="Assigned">{tStatus('Assigned')}</option>
                  <option value="In Progress">{tStatus('In Progress')}</option>
                  <option value="On Hold">{tStatus('On Hold')}</option>
                  <option value="Resolved - Pending Verification">{tStatus('Resolved - Pending Verification')}</option>
                  <option value="Closed">{tStatus('Closed')}</option>
                </select>

                <Button size="xs" variant="outline" onClick={loadComplaints} aria-label={t('common.refresh')}>
                  <RefreshCw className="w-3.5 h-3.5" />
                </Button>
              </div>
            }
          >
            {loading ? (
              <SkeletonList rows={3} />
            ) : complaints.length === 0 ? (
              <EmptyState
                title={t('citizenDashboard.emptyTitle')}
                description={t('citizenDashboard.emptySubtitle')}
                actionLabel={t('citizenDashboard.fileFirstBtn')}
                onAction={() => onNavigate && onNavigate('submit_complaint')}
              />
            ) : (
              <>
                {/* Mobile Card Stack (< md) */}
                <div className="md:hidden space-y-3">
                  {complaints.map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 bg-[var(--paper)]/55 border border-[var(--rule)] rounded-[4px] space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--survey-green)]">
                          {item.reference_no}
                        </span>
                        <StatusBadge status={item.status} />
                      </div>
                      <div>
                        <div className="text-sm font-serif font-semibold text-[var(--ink)]">
                          {tCategory(item.problem)}
                        </div>
                        <div className="text-xs text-[var(--ink-2)] mt-0.5">
                          {item.incident_address} {item.borough ? `• ${item.borough}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[var(--rule)] text-xs">
                        <span className="font-mono text-[var(--ink-2)]">
                          ~{item.predicted_duration_hours ? `${item.predicted_duration_hours.toFixed(1)} hrs` : '—'}
                        </span>
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => onNavigate && onNavigate('track', item.reference_no)}
                        >
                          {t('citizenDashboard.trackBtn')} <ArrowRight className="w-3.5 h-3.5 ml-1 inline" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Ruled Table (>= md) */}
                <div className="hidden md:block overflow-x-auto -mx-5 -my-5">
                  <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                        <th className="px-5 py-3 font-mono text-[11px] uppercase tracking-wider">{t('citizenDashboard.refLabel')}</th>
                        <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider">{t('common.category')}</th>
                        <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider">{t('common.location')}</th>
                        <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider">{t('common.status')}</th>
                        <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider">{t('citizenDashboard.etaLabel')}</th>
                        <th className="px-5 py-3 font-mono text-[11px] uppercase tracking-wider text-right">{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rule)]">
                      {complaints.map((item) => (
                        <tr key={item.id} className="hover:bg-[var(--paper)]/70 transition-colors">
                          <td className="px-5 py-3 font-mono font-semibold text-[var(--survey-green)] whitespace-nowrap">
                            {item.reference_no}
                          </td>
                          <td className="px-3 py-3 font-medium text-[var(--ink)] max-w-[200px]">
                            <div className="truncate font-semibold" title={item.problem}>{tCategory(item.problem)}</div>
                            <div className="text-[11px] text-[var(--ink-2)] truncate" title={item.problem_detail}>{item.problem_detail}</div>
                          </td>
                          <td className="px-3 py-3 text-[var(--ink)] max-w-[180px]">
                            <div className="truncate" title={item.incident_address}>{item.incident_address}</div>
                            <div className="text-[11px] text-[var(--ink-2)] truncate">{item.borough} {item.incident_zip}</div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <StatusBadge status={item.status} />
                          </td>
                          <td className="px-3 py-3 font-mono text-[var(--survey-green)] whitespace-nowrap">
                            ~{item.predicted_duration_hours ? `${item.predicted_duration_hours.toFixed(1)} hrs` : '—'}
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => onNavigate && onNavigate('track', item.reference_no)}
                            >
                              {t('citizenDashboard.trackBtn')} <ArrowRight className="w-3.5 h-3.5 ml-1 inline" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          {/* G. Verified Civic Impact (Real Closed Counts by Category Only) */}
          <HeaderRule
            index="02"
            title={t('citizenUpgrade.communityImpactTitle')}
            subtitle={t('citizenUpgrade.communityImpactSubtitle')}
          />
          <Card>
            {closedByCategory.length === 0 ? (
              <p className="text-xs text-[var(--ink-2)] py-4 text-center">
                {t('citizenUpgrade.communityImpactEmpty')}
              </p>
            ) : (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={closedByCategory} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#4A5560' }} />
                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: '#16202A' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FBFAF6',
                        border: '1px solid #D9D3C5',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" fill="#0F5C4D" radius={[0, 2, 2, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>

        {/* Secondary Column (4 cols): Rewards, Privacy & Badges */}
        <div className="lg:col-span-4 space-y-5">
          <Card
            title={t('nav.civicRewards')}
            subtitle={rewardSummary ? rewardSummary.current_level : t('common.loading')}
            headerAction={
              rewardSummary?.city_rank ? <RankBadge rank={rewardSummary.city_rank} points={rewardSummary.available_points} /> : null
            }
          >
            {!rewardSummary ? (
              <p className="text-xs text-[var(--ink-2)] py-4">{t('common.loading')}</p>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-lg font-semibold text-[var(--survey-green)]">
                    {rewardSummary.available_points} pts
                  </span>
                  <span className="font-mono text-[11px] text-[var(--ink-2)]">
                    {rewardSummary.pending_points} {t('citizenRewards.pendingPoints')}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--ink-2)]">{t('citizenUpgrade.nextRankProgress')}</span>
                    <span className="font-mono text-[var(--ink)]">
                      {rewardSummary.next_level
                        ? `${rewardSummary.points_to_next_level} ${t('citizenUpgrade.pointsRemaining')}`
                        : rewardSummary.current_level}
                    </span>
                  </div>
                  <ProgressBar
                    value={rewardSummary.progress_percent}
                    max={100}
                    label={t('citizenUpgrade.nextRankProgress')}
                  />
                </div>

                {/* Privacy Consent Indicator */}
                <div className="p-3 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] flex items-start gap-2">
                  {rewardSummary.leaderboard_consent ? (
                    <Shield className="w-4 h-4 text-[var(--leaf)] shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Lock className="w-4 h-4 text-[var(--ink-2)] shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <p className="text-[11px] text-[var(--ink-2)] leading-relaxed">
                    {rewardSummary.leaderboard_consent
                      ? `${t('citizenRewards.publicOptIn')}: ${rewardSummary.display_name}`
                      : t('citizenUpgrade.privateAccountNotice')}
                  </p>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onNavigate && onNavigate('citizen_rewards')}
                  className="w-full justify-center"
                >
                  <Award className="w-4 h-4 mr-1.5 text-[var(--survey-green)]" />
                  {t('nav.civicRewards')} <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Button>
              </div>
            )}
          </Card>

          {/* Badges Snapshot */}
          {rewardSummary?.badges && rewardSummary.badges.length > 0 && (
            <Card
              title={t('citizenRewards.badgesTitle')}
              subtitle={`${rewardSummary.verified_complaints_count || 0} ${t('citizenUpgrade.verifiedResolutionsSuffix')}`}
            >
              <div className="space-y-2.5">
                {rewardSummary.badges.slice(0, 4).map((b) => (
                  <BadgeTile
                    key={b.id}
                    badge={b}
                    verifiedCount={rewardSummary.verified_complaints_count || 0}
                    unlockedLabel={t('citizenUpgrade.unlocked')}
                    lockedLabel={t('citizenUpgrade.locked')}
                    earnedOnLabel={t('citizenUpgrade.earnedOn')}
                    requiresLabel={t('citizenUpgrade.requiresVerified')}
                  />
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Mobile Sticky Primary Action */}
      <div className="sm:hidden fixed bottom-3 inset-x-4 z-30">
        <Button
          variant="primary"
          size="lg"
          onClick={() => onNavigate && onNavigate('submit_complaint')}
          className="w-full justify-center shadow-lg min-h-[48px]"
          icon={PlusCircle}
        >
          {t('citizenDashboard.newComplaint')}
        </Button>
      </div>
    </div>
  );
}
