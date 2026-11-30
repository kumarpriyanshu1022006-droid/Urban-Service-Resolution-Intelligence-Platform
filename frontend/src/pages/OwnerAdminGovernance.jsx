import React, { useState, useEffect, useCallback } from 'react';
import { Crown, Plus, KeyRound, Power, Edit3, RefreshCw, Copy, Check, ShieldCheck } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import Modal from '../components/ui/Modal';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchOwnerAdmins,
  createOwnerAdmin,
  updateOwnerAdmin,
  toggleOwnerAdminStatus,
  resetOwnerAdminPassword,
} from '../services/api';
import { useLanguage } from '../i18n';
import { ADMIN_PERMISSION_MODULES, ALL_GRANULAR_PERMISSIONS } from '../utils/permissions';

const ALL_PERMISSIONS = ALL_GRANULAR_PERMISSIONS;

export default function OwnerAdminGovernance() {
  const { t } = useLanguage();
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [credResult, setCredResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formDept, setFormDept] = useState('');
  const [formPerms, setFormPerms] = useState(ALL_PERMISSIONS);

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    const res = await fetchOwnerAdmins();
    if (res.success) {
      setAdmins(res.data || []);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadAdmins();
  }, [loadAdmins]);

  const togglePerm = (perm) => {
    setFormPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    const res = await createOwnerAdmin({
      full_name: formName.trim(),
      email: formEmail.trim(),
      department: formDept.trim() || null,
      admin_permissions: formPerms,
    });
    setSubmitting(false);
    if (!res.success) {
      setErrorMsg(res.error || t('common.unknownError'));
      return;
    }
    setShowCreate(false);
    setCredResult(res.data);
    setCopied(false);
    loadAdmins();
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await updateOwnerAdmin(editTarget.id, {
      full_name: formName.trim(),
      department: formDept.trim() || null,
      admin_permissions: editTarget.is_owner ? undefined : formPerms,
    });
    setSubmitting(false);
    if (!res.success) {
      setErrorMsg(res.error || t('common.unknownError'));
      return;
    }
    setEditTarget(null);
    setSuccessMsg(res.data?.message || t('owner.adminUpdated'));
    loadAdmins();
  };

  const handleConfirmed = async () => {
    if (!confirmAction) return;
    const { type, row } = confirmAction;
    setSubmitting(true);
    setErrorMsg(null);
    let res;
    if (type === 'status') {
      res = await toggleOwnerAdminStatus(row.id, !row.is_active);
    } else if (type === 'reset') {
      res = await resetOwnerAdminPassword(row.id);
    }
    setSubmitting(false);
    setConfirmAction(null);
    if (!res?.success) {
      setErrorMsg(res?.error || t('common.unknownError'));
      return;
    }
    if (type === 'reset') {
      setCredResult(res.data);
      setCopied(false);
    } else {
      setSuccessMsg(t('owner.adminStatusUpdated'));
    }
    loadAdmins();
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('owner.adminGovTitle')}
        subtitle={t('owner.adminGovSubtitle')}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={loadAdmins} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              {t('common.refresh')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setFormName('');
                setFormEmail('');
                setFormDept('Operations');
                setFormPerms(ALL_PERMISSIONS);
                setShowCreate(true);
              }}
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              {t('owner.createAdminBtn')}
            </Button>
          </div>
        }
      />

      {errorMsg && <Notice variant="danger" title={t('common.error')}>{errorMsg}</Notice>}
      {successMsg && <Notice variant="success" title={t('common.success')}>{successMsg}</Notice>}

      <Card className="p-4 sm:p-5">
        <div className="overflow-x-auto border border-[var(--rule)] rounded-[4px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--paper)] border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--ink-2)]">
                <th className="py-2.5 px-3 font-semibold">{t('owner.colAdmin')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colRole')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('owner.colPermissions')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('common.status')}</th>
                <th className="py-2.5 px-3 font-semibold">{t('deptAccounts.colLastLogin')}</th>
                <th className="py-2.5 px-3 font-semibold text-right">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rule)] bg-[var(--sheet)]">
              {loading ? (
                <tr><td colSpan={6} className="py-8 text-center text-[var(--ink-2)]">{t('common.loading')}</td></tr>
              ) : (
                admins.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--paper)]/50">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[var(--ink)]">{row.full_name}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-2)]">{row.email}</div>
                    </td>
                    <td className="py-3 px-3">
                      {row.role === 'super_admin' || row.is_owner ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[#FDF4E5] text-[#8F5914] border border-[#E5C99B]">
                          <Crown className="w-3 h-3" />
                          SUPER ADMIN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] text-[10px] font-semibold bg-[#EBF3FA] text-[#245C8F] border border-[#B8D2EA]">
                          <ShieldCheck className="w-3 h-3" />
                          ADMIN
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap gap-1">
                        {(row.admin_permissions || []).map((p) => (
                          <span key={p} className="px-1.5 py-0.5 rounded-[2px] bg-[var(--paper)] border border-[var(--rule)] font-mono text-[10px]">
                            {p}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span className={`px-2 py-0.5 rounded-[2px] text-[10px] font-semibold ${row.is_active ? 'bg-[#E8F3EE] text-[#1D5E46]' : 'bg-[#FBECEB] text-[#9B2C24]'}`}>
                        {row.is_active ? t('deptAccounts.activeBadge') : t('deptAccounts.inactiveBadge')}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[var(--ink-2)]">{row.last_login_at || '—'}</td>
                    <td className="py-3 px-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditTarget(row);
                            setFormName(row.full_name || '');
                            setFormDept(row.department || '');
                            setFormPerms(Array.isArray(row.admin_permissions) ? row.admin_permissions : ALL_PERMISSIONS);
                          }}
                        >
                          <Edit3 className="w-3 h-3 mr-1" />
                          {t('owner.editBtn')}
                        </Button>
                        {!row.is_owner && row.role !== 'super_admin' && (
                          <>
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
                              variant={row.is_active ? 'danger' : 'primary'}
                              onClick={() => setConfirmAction({ type: 'status', row })}
                            >
                              <Power className="w-3 h-3 mr-1" />
                              {row.is_active ? t('deptAccounts.deactivateBtn') : t('deptAccounts.activateBtn')}
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Create Admin Modal */}
      <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title={t('owner.createAdminModalTitle')}>
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">{t('authModal.fullNameLabel')}</label>
            <input type="text" required value={formName} onChange={(e) => setFormName(e.target.value)} className="w-full px-3 py-2 border border-[var(--rule)] rounded-[4px] bg-[var(--sheet)]" />
          </div>
          <div>
            <label className="block font-semibold mb-1">{t('authModal.emailLabel')}</label>
            <input type="email" required value={formEmail} onChange={(e) => setFormEmail(e.target.value)} className="w-full px-3 py-2 border border-[var(--rule)] rounded-[4px] bg-[var(--sheet)]" />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block font-semibold">{t('owner.permissionsLabel')}</label>
              <div className="flex gap-2">
                <button type="button" onClick={() => setFormPerms(ALL_PERMISSIONS)} className="text-[11px] text-[var(--survey-green)] hover:underline cursor-pointer">
                  All
                </button>
                <button type="button" onClick={() => setFormPerms([])} className="text-[11px] text-[var(--brick)] hover:underline cursor-pointer">
                  Clear
                </button>
              </div>
            </div>
            <div className="max-h-56 overflow-y-auto border border-[var(--rule)] rounded-[4px] divide-y divide-[var(--rule)] bg-[var(--paper)]/40">
              {ADMIN_PERMISSION_MODULES.map((mod) => (
                <div key={mod.key} className="p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink)]">{mod.label}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {mod.actions.map((act) => {
                      const permKey = `${mod.key}:${act}`;
                      const checked = formPerms.includes('*') || formPerms.includes(mod.key) || formPerms.includes(permKey);
                      return (
                        <label key={permKey} className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] cursor-pointer">
                          <input type="checkbox" checked={checked} onChange={() => togglePerm(permKey)} />
                          <span className="font-mono text-[10px]">{act}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>{t('owner.createAdminBtn')}</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Admin Modal */}
      <Modal isOpen={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={t('owner.editAdminModalTitle')}>
        <form onSubmit={handleUpdate} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">{t('authModal.fullNameLabel')}</label>
            <input type="text" required value={formName} onChange={(e) => setFormName(e.target.value)} className="w-full px-3 py-2 border border-[var(--rule)] rounded-[4px] bg-[var(--sheet)]" />
          </div>
          {!editTarget?.is_owner && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block font-semibold">{t('owner.permissionsLabel')}</label>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setFormPerms(ALL_PERMISSIONS)} className="text-[11px] text-[var(--survey-green)] hover:underline cursor-pointer">
                    All
                  </button>
                  <button type="button" onClick={() => setFormPerms([])} className="text-[11px] text-[var(--brick)] hover:underline cursor-pointer">
                    Clear
                  </button>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto border border-[var(--rule)] rounded-[4px] divide-y divide-[var(--rule)] bg-[var(--paper)]/40">
                {ADMIN_PERMISSION_MODULES.map((mod) => (
                  <div key={mod.key} className="p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--ink)]">{mod.label}</span>
                    <div className="flex flex-wrap gap-1.5">
                      {mod.actions.map((act) => {
                        const permKey = `${mod.key}:${act}`;
                        const checked = formPerms.includes('*') || formPerms.includes(mod.key) || formPerms.includes(permKey);
                        return (
                          <label key={permKey} className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-[var(--rule)] rounded-[2px] bg-[var(--sheet)] cursor-pointer">
                            <input type="checkbox" checked={checked} onChange={() => togglePerm(permKey)} />
                            <span className="font-mono text-[10px]">{act}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditTarget(null)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>{t('common.saveChanges')}</Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Action Modal */}
      <Modal isOpen={Boolean(confirmAction)} onClose={() => setConfirmAction(null)} title={t('deptAccounts.confirmTitle')}>
        <div className="space-y-4 text-xs">
          <p className="text-[var(--ink-2)]">
            {confirmAction?.type === 'reset'
              ? t('owner.confirmResetAdminText')
              : confirmAction?.row?.is_active
              ? t('owner.confirmDeactivateAdminText')
              : t('owner.confirmActivateAdminText')}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmAction(null)}>{t('common.cancel')}</Button>
            <Button type="button" variant="primary" size="sm" loading={submitting} onClick={handleConfirmed}>{t('common.confirm')}</Button>
          </div>
        </div>
      </Modal>

      {/* One-Time Credential Modal */}
      <Modal isOpen={Boolean(credResult)} onClose={() => setCredResult(null)} title={t('owner.oneTimeAdminCredTitle')}>
        {credResult && (
          <div className="space-y-3 text-xs">
            <Notice variant="success" title={t('common.success')}>{credResult.message}</Notice>
            <div className="p-3 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)] space-y-2">
              <div><span className="text-[var(--ink-2)]">{t('authModal.emailLabel')}:</span> <span className="font-mono font-semibold">{credResult.email}</span></div>
              <div className="flex items-center justify-between gap-2">
                <code className="px-2 py-1 rounded bg-[var(--sheet)] border border-[var(--rule)] font-mono font-bold text-[var(--survey-green)] select-all">
                  {credResult.one_time_password}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(credResult.one_time_password);
                      setCopied(true);
                    } catch { /* selectable */ }
                  }}
                >
                  {copied ? <Check className="w-3.5 h-3.5 mr-1" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                  {copied ? t('deptAccounts.copied') : t('deptAccounts.copyBtn')}
                </Button>
              </div>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setCredResult(null)}>{t('common.done')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
