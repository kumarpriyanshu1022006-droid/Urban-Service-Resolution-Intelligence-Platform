import React, { useState, useEffect, useCallback } from 'react';
import {
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  ShieldAlert,
  Copy,
  Check,
  Search,
  Edit3,
  Power,
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import Modal from '../components/ui/Modal';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchDepartmentAccounts,
  createDepartmentAccount,
  updateDepartmentAccountEmail,
  resetDepartmentAccountPassword,
  resendDepartmentInvite,
  updateDepartmentAccountStatus,
} from '../services/api';
import { useLanguage } from '../i18n';

export default function DepartmentAccounts() {
  const { t } = useLanguage();
  const [accounts, setAccounts] = useState([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState('ALL');
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Create / Edit Email Modal
  const [createTarget, setCreateTarget] = useState(null);
  const [editEmailTarget, setEditEmailTarget] = useState(null);
  const [emailInput, setEmailInput] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Confirm Reset/Resend/Status Modal
  const [confirmAction, setConfirmAction] = useState(null);

  // One-time credential display modal
  const [credentialResult, setCredentialResult] = useState(null);
  const [copiedPw, setCopiedPw] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchDepartmentAccounts();
    if (res.success && res.data) {
      setAccounts(res.data.accounts || []);
      setSmtpConfigured(Boolean(res.data.smtp_configured));
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    if (!createTarget) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await createDepartmentAccount(createTarget.department_id, emailInput.trim());
    setSubmitting(false);
    if (!res.success) {
      setErrorMsg(res.error || t('common.unknownError'));
      return;
    }
    setCreateTarget(null);
    setEmailInput('');
    setCredentialResult(res.data);
    setCopiedPw(false);
    loadAccounts();
  };

  const handleUpdateEmail = async (e) => {
    e.preventDefault();
    if (!editEmailTarget) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await updateDepartmentAccountEmail(editEmailTarget.department_id, emailInput.trim());
    setSubmitting(false);
    if (!res.success) {
      setErrorMsg(res.error || t('common.unknownError'));
      return;
    }
    setEditEmailTarget(null);
    setEmailInput('');
    setSuccessMsg(res.data?.message || t('deptAccounts.emailUpdated'));
    loadAccounts();
  };

  const handleConfirmedAction = async () => {
    if (!confirmAction) return;
    const { type, row } = confirmAction;
    setSubmitting(true);
    setErrorMsg(null);
    let res;
    if (type === 'reset') {
      res = await resetDepartmentAccountPassword(row.department_id);
    } else if (type === 'resend') {
      res = await resendDepartmentInvite(row.department_id);
    } else if (type === 'status') {
      res = await updateDepartmentAccountStatus(row.department_id, !row.is_active);
    }
    setSubmitting(false);
    setConfirmAction(null);
    if (!res?.success) {
      setErrorMsg(res?.error || t('common.unknownError'));
      return;
    }
    if (type === 'reset' || type === 'resend') {
      setCredentialResult(res.data);
      setCopiedPw(false);
    } else {
      setSuccessMsg(
        !row.is_active ? t('deptAccounts.accountActivated') : t('deptAccounts.accountDeactivated')
      );
    }
    loadAccounts();
  };

  const handleCopyPassword = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPw(true);
      setTimeout(() => setCopiedPw(false), 2500);
    } catch {
      // Clipboard fallback not needed; text is selectable
    }
  };

  const filtered = accounts.filter((row) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (row.department_name || '').toLowerCase().includes(q) ||
      (row.department_code || '').toLowerCase().includes(q) ||
      (row.login_email || '').toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (filterMode === 'HAS_ACCOUNT') return row.has_account;
    if (filterMode === 'NO_ACCOUNT') return !row.has_account;
    if (filterMode === 'ACTIVE') return row.has_account && row.is_active;
    if (filterMode === 'INACTIVE') return row.has_account && !row.is_active;
    return true;
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('deptAccounts.title')}
        subtitle={t('deptAccounts.subtitle')}
        actions={
          <Button variant="outline" size="sm" onClick={loadAccounts} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        }
      />

      {!smtpConfigured && (
        <Notice variant="warning" title={t('deptAccounts.smtpWarningTitle')}>
          {t('deptAccounts.smtpWarningBody')}
        </Notice>
      )}

      {errorMsg && (
        <Notice variant="danger" title={t('common.error')}>
          {errorMsg}
        </Notice>
      )}
      {successMsg && (
        <Notice variant="success" title={t('common.success')}>
          {successMsg}
        </Notice>
      )}

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('deptAccounts.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'HAS_ACCOUNT', 'NO_ACCOUNT', 'ACTIVE', 'INACTIVE'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-[4px] border cursor-pointer transition-colors ${
                  filterMode === mode
                    ? 'bg-[var(--survey-green)] text-white border-[var(--survey-green)]'
                    : 'bg-[var(--sheet)] text-[var(--ink-2)] border-[var(--rule)] hover:text-[var(--ink)]'
                }`}
              >
                {t(`deptAccounts.filters.${mode}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--ink-2)]">
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colDepartment')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colLoginEmail')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colAccountStatus')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colEmailDelivery')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colLastLogin')}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{t('deptAccounts.colActions')}</th>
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
                    {t('deptAccounts.empty')}
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.department_id} className="hover:bg-[var(--paper)]/50">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[var(--ink)]">{row.department_name}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-2)]">
                        {row.department_code} • {row.department_status}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[var(--ink)]">
                      {row.login_email || <span className="text-[var(--ink-2)] italic">{t('deptAccounts.notCreated')}</span>}
                    </td>
                    <td className="py-3 px-3">
                      {!row.has_account ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[var(--paper)] border border-[var(--rule)] text-[var(--ink-2)]">
                          {t('deptAccounts.noAccountBadge')}
                        </span>
                      ) : row.is_active ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[#E8F3EE] text-[#1D5E46] border border-[#B7DBC9]">
                            <ShieldCheck className="w-3 h-3" />
                            {t('deptAccounts.activeBadge')}
                          </span>
                          {row.must_change_password && (
                            <div className="text-[10px] text-[#8F5914] font-medium">
                              {t('deptAccounts.tempPasswordPending')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[#FBECEB] text-[#9B2C24] border border-[#EBC0BC]">
                          <ShieldAlert className="w-3 h-3" />
                          {t('deptAccounts.inactiveBadge')}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      {row.last_email_status ? (
                        <div>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-[2px] font-mono text-[10px] font-semibold ${
                              row.last_email_status === 'DELIVERED'
                                ? 'bg-[#E8F3EE] text-[#1D5E46]'
                                : row.last_email_status === 'SMTP_NOT_CONFIGURED'
                                ? 'bg-[#FDF4E5] text-[#8F5914]'
                                : 'bg-[#FBECEB] text-[#9B2C24]'
                            }`}
                          >
                            {row.last_email_status}
                          </span>
                          {row.last_email_sent_at && (
                            <div className="text-[10px] text-[var(--ink-2)] mt-0.5">{row.last_email_sent_at}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--ink-2)]">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[var(--ink-2)]">
                      {row.last_login_at || '—'}
                    </td>
                    <td className="py-3 px-3 text-right">
                      {!row.has_account ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setCreateTarget(row);
                            setEmailInput('');
                            setErrorMsg(null);
                          }}
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" />
                          {t('deptAccounts.createBtn')}
                        </Button>
                      ) : (
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditEmailTarget(row);
                              setEmailInput(row.login_email || '');
                              setErrorMsg(null);
                            }}
                          >
                            <Edit3 className="w-3 h-3 mr-1" />
                            {t('deptAccounts.editEmailBtn')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmAction({ type: 'reset', row })}
                          >
                            <KeyRound className="w-3 h-3 mr-1" />
                            {t('deptAccounts.resetPasswordBtn')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmAction({ type: 'resend', row })}
                          >
                            <Send className="w-3 h-3 mr-1" />
                            {t('deptAccounts.resendInviteBtn')}
                          </Button>
                          <Button
                            size="sm"
                            variant={row.is_active ? 'danger' : 'primary'}
                            onClick={() => setConfirmAction({ type: 'status', row })}
                          >
                            <Power className="w-3 h-3 mr-1" />
                            {row.is_active ? t('deptAccounts.deactivateBtn') : t('deptAccounts.activateBtn')}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Create Department Account Modal */}
      <Modal
        isOpen={Boolean(createTarget)}
        onClose={() => setCreateTarget(null)}
        title={t('deptAccounts.createModalTitle')}
        subtitle={createTarget ? `${createTarget.department_name} (${createTarget.department_code})` : ''}
      >
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--ink)] mb-1">
              {t('deptAccounts.loginEmailLabel')} <span className="text-[var(--brick)]">*</span>
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="dept-ops@city.gov"
                className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
              />
            </div>
            <p className="text-[11px] text-[var(--ink-2)] mt-1.5">
              {t('deptAccounts.createModalHelp')}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {t('deptAccounts.createSubmitBtn')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Email Modal */}
      <Modal
        isOpen={Boolean(editEmailTarget)}
        onClose={() => setEditEmailTarget(null)}
        title={t('deptAccounts.editEmailModalTitle')}
        subtitle={editEmailTarget ? `${editEmailTarget.department_name} (${editEmailTarget.department_code})` : ''}
      >
        <form onSubmit={handleUpdateEmail} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--ink)] mb-1">
              {t('deptAccounts.loginEmailLabel')} <span className="text-[var(--brick)]">*</span>
            </label>
            <input
              type="email"
              required
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditEmailTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {t('common.saveChanges')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={t('deptAccounts.confirmTitle')}
        subtitle={
          confirmAction ? `${confirmAction.row.department_name} (${confirmAction.row.department_code})` : ''
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--ink-2)]">
            {confirmAction?.type === 'reset' && t('deptAccounts.confirmResetText')}
            {confirmAction?.type === 'resend' && t('deptAccounts.confirmResendText')}
            {confirmAction?.type === 'status' &&
              (confirmAction.row.is_active
                ? t('deptAccounts.confirmDeactivateText')
                : t('deptAccounts.confirmActivateText'))}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmAction(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" loading={submitting} onClick={handleConfirmedAction}>
              {t('common.confirm')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* One-Time Temporary Credential Display Modal */}
      <Modal
        isOpen={Boolean(credentialResult)}
        onClose={() => setCredentialResult(null)}
        title={t('deptAccounts.credentialsTitle')}
        subtitle={
          credentialResult
            ? `${credentialResult.department_name} (${credentialResult.department_code})`
            : ''
        }
      >
        {credentialResult && (
          <div className="space-y-4">
            <Notice
              variant={credentialResult.email_delivery?.sent ? 'success' : 'warning'}
              title={
                credentialResult.email_delivery?.sent
                  ? t('deptAccounts.emailDeliveredTitle')
                  : t('deptAccounts.emailNotDeliveredTitle')
              }
            >
              {credentialResult.email_delivery?.message}
            </Notice>

            <div className="p-3.5 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)] space-y-2.5 text-xs">
              <div>
                <div className="text-[11px] text-[var(--ink-2)]">{t('deptAccounts.loginEmailLabel')}</div>
                <div className="font-mono font-semibold text-[var(--ink)]">{credentialResult.login_email}</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--ink-2)]">{t('deptAccounts.oneTimeTempPassword')}</div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <code className="px-2.5 py-1.5 rounded-[4px] bg-[var(--sheet)] border border-[var(--rule)] font-mono text-sm font-bold text-[var(--survey-green)] select-all">
                    {credentialResult.one_time_password}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleCopyPassword(credentialResult.one_time_password)}
                  >
                    {copiedPw ? <Check className="w-3.5 h-3.5 mr-1" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                    {copiedPw ? t('deptAccounts.copied') : t('deptAccounts.copyBtn')}
                  </Button>
                </div>
              </div>
              <div className="text-[11px] text-[var(--ink-2)]">
                {t('deptAccounts.expiresAtLabel')}: <span className="font-mono">{credentialResult.temp_password_expires_at} UTC</span>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="button" variant="primary" size="sm" onClick={() => setCredentialResult(null)}>
                {t('common.done')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
