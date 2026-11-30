import React, { useState, useEffect, useCallback } from 'react';
import { ShieldAlert, RefreshCw, KeyRound, Lock } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import { fetchOwnerSecurityAudit } from '../services/api';
import { useLanguage } from '../i18n';

export default function OwnerSecurityCenter() {
  const { t } = useLanguage();
  const [audit, setAudit] = useState({ login_events: [], audit_logs: [], otp_events: [] });
  const [activeSubTab, setActiveSubTab] = useState('logins');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  const loadSecurity = useCallback(async () => {
    setLoading(true);
    const res = await fetchOwnerSecurityAudit(60);
    if (res.success && res.data) {
      setAudit(res.data);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadSecurity();
  }, [loadSecurity]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('owner.securityTitle')}
        subtitle={t('owner.securitySubtitle')}
        actions={
          <Button variant="outline" size="sm" onClick={loadSecurity} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        }
      />

      {errorMsg && <Notice variant="danger" title={t('common.error')}>{errorMsg}</Notice>}

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'logins', label: t('owner.tabLogins'), icon: Lock },
          { id: 'audit', label: t('owner.tabAuditLogs'), icon: ShieldAlert },
          { id: 'otp', label: t('owner.tabOtpEvents'), icon: KeyRound },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3 py-2 text-xs font-semibold rounded-[4px] border flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === tab.id
                  ? 'bg-[var(--survey-green)] text-white border-[var(--survey-green)]'
                  : 'bg-[var(--sheet)] text-[var(--ink-2)] border-[var(--rule)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      <Card className="p-4 sm:p-5">
        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          {activeSubTab === 'logins' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase text-[var(--ink-2)]">
                  <th className="py-2.5 px-3">{t('authModal.emailLabel')}</th>
                  <th className="py-2.5 px-3">{t('owner.colRole')}</th>
                  <th className="py-2.5 px-3">{t('common.status')}</th>
                  <th className="py-2.5 px-3">IP</th>
                  <th className="py-2.5 px-3">{t('common.timestamp')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
                {(audit.login_events || []).map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 px-3 font-mono">{ev.email}</td>
                    <td className="py-2.5 px-3 font-mono">{ev.role || ev.account_type}</td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold ${ev.success ? 'bg-[#E8F3EE] text-[#1D5E46]' : 'bg-[#FBECEB] text-[#9B2C24]'}`}>
                        {ev.success ? 'SUCCESS' : ev.failure_reason || 'FAILED'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--ink-2)]">{ev.ip_address || '—'}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--ink-2)]">{ev.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeSubTab === 'audit' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase text-[var(--ink-2)]">
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Target</th>
                  <th className="py-2.5 px-3">Details</th>
                  <th className="py-2.5 px-3">{t('common.timestamp')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
                {(audit.audit_logs || []).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-3 font-mono font-semibold">{log.action}</td>
                    <td className="py-2.5 px-3 font-mono">{log.actor_email || '—'}</td>
                    <td className="py-2.5 px-3 font-mono">{log.target_email || '—'}</td>
                    <td className="py-2.5 px-3 text-[var(--ink-2)]">{log.details || '—'}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--ink-2)]">{log.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeSubTab === 'otp' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase text-[var(--ink-2)]">
                  <th className="py-2.5 px-3">{t('authModal.emailLabel')}</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Attempts</th>
                  <th className="py-2.5 px-3">Used</th>
                  <th className="py-2.5 px-3">{t('common.timestamp')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
                {(audit.otp_events || []).map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 px-3 font-mono">{o.email}</td>
                    <td className="py-2.5 px-3 font-mono">{o.account_type}</td>
                    <td className="py-2.5 px-3 font-mono">{o.attempts} / {o.max_attempts}</td>
                    <td className="py-2.5 px-3 font-mono">{o.used_at || 'Unused'}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--ink-2)]">{o.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}
