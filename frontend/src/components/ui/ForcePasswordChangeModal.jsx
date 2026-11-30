import React, { useState } from 'react';
import { ShieldAlert, Lock } from 'lucide-react';
import Modal from './Modal';
import Button from './Button';
import Notice from './Notice';
import { changeOwnPassword } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../i18n';

/**
 * Mandatory first-login password change modal shown whenever user.must_change_password is true.
 */
export default function ForcePasswordChangeModal() {
  const { user, refreshUser, logout } = useAuth();
  const { t } = useLanguage();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  if (!user?.must_change_password) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError(t('forcePassword.currentRequired'));
      return;
    }
    if (newPassword.length < 8) {
      setError(t('forcePassword.minLength'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('authModal.passwordMismatch'));
      return;
    }
    if (newPassword === currentPassword) {
      setError(t('forcePassword.mustDiffer'));
      return;
    }

    setSubmitting(true);
    const res = await changeOwnPassword(currentPassword, newPassword);
    setSubmitting(false);
    if (!res.success) {
      setError(res.error || t('common.unknownError'));
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    await refreshUser();
  };

  return (
    <Modal
      isOpen={true}
      onClose={() => {}}
      title={t('forcePassword.title')}
      subtitle={user.email}
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Notice variant="warning" title={t('forcePassword.noticeTitle')}>
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{t('forcePassword.noticeBody')}</span>
          </div>
        </Notice>

        {error && (
          <Notice variant="danger" title={t('common.error')}>
            {error}
          </Notice>
        )}

        <div>
          <label className="block text-xs font-semibold text-[var(--ink)] mb-1">
            {t('forcePassword.currentLabel')}
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[var(--ink)] mb-1">
            {t('forcePassword.newLabel')}
          </label>
          <input
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[var(--ink)] mb-1">
            {t('authModal.confirmPasswordLabel')}
          </label>
          <input
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
          />
        </div>

        <div className="flex items-center justify-between pt-2">
          <Button type="button" variant="outline" size="sm" onClick={logout}>
            {t('forcePassword.signOutBtn')}
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={submitting}>
            {t('forcePassword.submitBtn')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
