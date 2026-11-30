import React, { useState, useEffect, useCallback } from 'react';
import { KeyRound, Mail, LogOut, ShieldCheck, RefreshCw } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchAdminAccount,
  updateAdminEmail,
  updateAdminPassword,
  adminLogoutAllSessions
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';

export default function AdminAccountSettings() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [account, setAccount] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const [emailCurrentPw, setEmailCurrentPw] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);

  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const [successMsg, setSuccessMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const loadAccount = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminAccount();
    if (res.success && res.data) {
      setAccount(res.data.account);
      setNewEmail(res.data.account?.email || '');
      setAuditLogs(res.data.audit_logs || []);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadAccount();
  }, [loadAccount]);

  const handleUpdateEmail = async (e) => {
    e.preventDefault();
    setSuccessMsg(null);
    setErrorMsg(null);
    if (!newEmail.trim().includes('@') || !emailCurrentPw) {
      setErrorMsg(t('adminControl.emailUpdateValidation'));
      return;
    }
    setSavingEmail(true);
    const res = await updateAdminEmail(emailCurrentPw, newEmail.trim());
    setSavingEmail(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Email updated.');
      setEmailCurrentPw('');
      loadAccount();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setSuccessMsg(null);
    setErrorMsg(null);
    if (pwNew.length < 8) {
      setErrorMsg(t('adminControl.passwordMinLen'));
      return;
    }
    if (pwNew !== pwConfirm) {
      setErrorMsg(t('authModal.passwordMismatch'));
      return;
    }
    setSavingPw(true);
    const res = await updateAdminPassword(pwCurrent, pwNew);
    setSavingPw(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Password updated.');
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
      loadAccount();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const handleLogoutAll = async () => {
    setSuccessMsg(null);
    setErrorMsg(null);
    const res = await adminLogoutAllSessions();
    if (res.success) {
      logout();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        index="09"
        title={t('adminControl.securityTitle')}
        subtitle={t('adminControl.securitySubtitle')}
        action={
          <Button size="sm" variant="outline" onClick={loadAccount}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            {t('common.refresh')}
          </Button>
        }
      />

      {successMsg && (
        <Notice variant="success" title={t('common.success')}>
          {successMsg}
        </Notice>
      )}
      {errorMsg && (
        <Notice variant="danger" title={t('common.error')}>
          {errorMsg}
        </Notice>
      )}

      {loading && !account ? (
        <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('common.loading')}</div>
      ) : (
        <>
          <Card title={t('adminControl.currentAccountTitle')}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-[11px] text-[var(--ink-2)] block">{t('authModal.emailLabel')}</span>
                <span className="font-mono font-semibold text-[var(--ink)]">{account?.email}</span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--ink-2)] block">{t('adminControl.lastLoginLabel')}</span>
                <span className="font-mono text-[var(--ink)]">{account?.last_login_at || '—'}</span>
              </div>
              <div className="flex sm:justify-end items-center">
                <Button size="sm" variant="outline" onClick={handleLogoutAll} icon={LogOut}>
                  {t('adminControl.logoutAllBtn')}
                </Button>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Change Email */}
            <Card title={t('adminControl.changeEmailTitle')}>
              <form onSubmit={handleUpdateEmail} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-[var(--ink)] mb-1">
                    {t('adminControl.newEmailLabel')}
                  </label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--ink)] mb-1">
                    {t('adminControl.currentPasswordLabel')}
                  </label>
                  <input
                    type="password"
                    value={emailCurrentPw}
                    onChange={(e) => setEmailCurrentPw(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                    required
                  />
                </div>
                <Button type="submit" size="sm" variant="primary" icon={Mail} loading={savingEmail} disabled={savingEmail}>
                  {t('adminControl.updateEmailBtn')}
                </Button>
              </form>
            </Card>

            {/* Change Password */}
            <Card title={t('adminControl.changePasswordTitle')}>
              <form onSubmit={handleUpdatePassword} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-[var(--ink)] mb-1">
                    {t('adminControl.currentPasswordLabel')}
                  </label>
                  <input
                    type="password"
                    value={pwCurrent}
                    onChange={(e) => setPwCurrent(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--ink)] mb-1">
                    {t('adminControl.newPasswordLabel')}
                  </label>
                  <input
                    type="password"
                    value={pwNew}
                    onChange={(e) => setPwNew(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.confirmPasswordLabel')}
                  </label>
                  <input
                    type="password"
                    value={pwConfirm}
                    onChange={(e) => setPwConfirm(e.target.value)}
                    className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                    required
                  />
                </div>
                <Button type="submit" size="sm" variant="primary" icon={KeyRound} loading={savingPw} disabled={savingPw}>
                  {t('adminControl.updatePasswordBtn')}
                </Button>
              </form>
            </Card>
          </div>

          {/* Audit Log */}
          <Card title={t('adminControl.auditLogTitle')}>
            {auditLogs.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--ink-2)]">{t('adminControl.noRecords')}</div>
            ) : (
              <div className="overflow-x-auto -mx-5 -my-5">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                      <th className="px-5 py-2.5 font-semibold">{t('adminControl.colAction')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('adminControl.colActor')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('adminControl.colTarget')}</th>
                      <th className="px-3 py-2.5 font-semibold">{t('adminControl.colDetails')}</th>
                      <th className="px-5 py-2.5 font-semibold text-right">{t('adminControl.colTimestamp')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rule)]">
                    {auditLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-[var(--paper)]/60">
                        <td className="px-5 py-2.5 font-mono font-semibold text-[#254A40]">{l.action}</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--ink-2)]">{l.actor_email || '—'}</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--ink)]">{l.target_email || '—'}</td>
                        <td className="px-3 py-2.5 text-[var(--ink-2)]">{l.details || '—'}</td>
                        <td className="px-5 py-2.5 text-right font-mono text-[var(--ink-2)]">{l.created_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
