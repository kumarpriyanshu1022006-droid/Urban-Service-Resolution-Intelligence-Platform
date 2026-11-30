import React, { useState, useEffect } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Mail, Phone, ShieldCheck, UserPlus } from 'lucide-react';
import Modal from './Modal';
import Button from './Button';
import Notice from './Notice';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../i18n';
import { requestOtpReset, verifyOtpCode, resetPasswordWithOtp } from '../../services/api';

/**
 * Municipal Survey Sheet Authentication Modal (Sign In, Citizen Registration, & OTP Recovery).
 * Preserves existing AuthContext login/register, token storage, and role redirects.
 */
export default function AuthModal({ isOpen, onClose, onAuthenticated, initialMode = 'login' }) {
  const { login, register } = useAuth();
  const { t } = useLanguage();
  const [mode, setMode] = useState(initialMode); // 'login' | 'register' | 'forgot'
  const [forgotStep, setForgotStep] = useState('request'); // 'request' | 'verify' | 'reset'
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setForgotStep('request');
      setOtpCode('');
      setResetToken('');
      setNewResetPassword('');
      setConfirmResetPassword('');
      setError(null);
      setSuccessMsg(null);
    }
  }, [isOpen, initialMode]);

  const resetMessages = () => {
    setError(null);
    setSuccessMsg(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t('authModal.invalidEmail'));
      return;
    }
    if (password.length < 6) {
      setError(t('authModal.invalidPassword'));
      return;
    }
    if (mode === 'register') {
      if (fullName.trim().length < 2) {
        setError(t('authModal.invalidName'));
        return;
      }
      if (password !== confirmPassword) {
        setError(t('authModal.passwordMismatch'));
        return;
      }
      if (!acceptTerms) {
        setError(t('authModal.termsRequired'));
        return;
      }
    }

    setSubmitting(true);
    const res =
      mode === 'login'
        ? await login(cleanEmail, password, rememberMe)
        : await register({
            full_name: fullName.trim(),
            email: cleanEmail,
            password,
            phone: phone.trim() || null,
          });

    setSubmitting(false);
    if (!res.success) {
      setError(res.error || t('authModal.authFailed'));
      return;
    }

    const role = res.user?.role;
    onClose();
    if (onAuthenticated) {
      onAuthenticated(role);
    }
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim();

    if (forgotStep === 'request') {
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setError(t('authModal.invalidEmail'));
        return;
      }
      setSubmitting(true);
      const res = await requestOtpReset(cleanEmail);
      setSubmitting(false);
      if (!res.success) {
        setError(res.error || t('common.unknownError'));
        return;
      }
      setSuccessMsg(res.data?.message || t('authModal.otpSentMsg'));
      setForgotStep('verify');
      return;
    }

    if (forgotStep === 'verify') {
      if (!/^\d{6}$/.test(otpCode.trim())) {
        setError(t('authModal.otpInvalidFormat'));
        return;
      }
      setSubmitting(true);
      const res = await verifyOtpCode(cleanEmail, otpCode.trim());
      setSubmitting(false);
      if (!res.success) {
        setError(res.error || t('common.unknownError'));
        return;
      }
      setResetToken(res.data?.reset_token || '');
      setSuccessMsg(t('authModal.otpVerifiedMsg'));
      setForgotStep('reset');
      return;
    }

    if (forgotStep === 'reset') {
      if (newResetPassword.length < 8) {
        setError(t('authModal.resetPasswordMinLen'));
        return;
      }
      if (newResetPassword !== confirmResetPassword) {
        setError(t('authModal.passwordMismatch'));
        return;
      }
      setSubmitting(true);
      const res = await resetPasswordWithOtp(resetToken, newResetPassword);
      setSubmitting(false);
      if (!res.success) {
        setError(res.error || t('common.unknownError'));
        return;
      }
      setMode('login');
      setForgotStep('request');
      setOtpCode('');
      setResetToken('');
      setNewResetPassword('');
      setConfirmResetPassword('');
      setPassword('');
      setSuccessMsg(res.data?.message || t('authModal.resetSuccessMsg'));
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        mode === 'forgot'
          ? t('authModal.forgotTitle')
          : mode === 'login'
          ? t('authModal.signInTitle')
          : t('authModal.registerTitle')
      }
      subtitle={t('authModal.subtitle')}
      maxWidth="max-w-3xl"
    >
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        {/* Desktop Contour / Civic Trust Side Panel */}
        <div className="hidden md:flex md:col-span-5 flex-col justify-between p-5 rounded-[4px] bg-[var(--night)] text-[#F5F2EB] border border-[#263340] relative overflow-hidden">
          <svg
            className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.12] text-[#2E7D4F]"
            viewBox="0 0 400 400"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M-20 300 C 80 240, 180 340, 280 250 S 360 180, 420 220" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M-20 240 C 90 180, 190 280, 290 190 S 360 120, 420 160" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <path d="M-20 180 C 100 120, 200 220, 300 130 S 370 70, 420 110" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
          <div className="relative space-y-3">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[#0F5C4D]/40 border border-[#2E7D4F]/50 font-mono text-[10px] text-[#A3D9B1]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('authModal.civicSeal')}</span>
            </div>
            <h4 className="font-serif text-lg text-[#F5F2EB] leading-snug">
              {t('authModal.sideHeadline')}
            </h4>
            <p className="text-xs text-[#9AA5B1] leading-relaxed">
              {t('authModal.sideBody')}
            </p>
          </div>
          <div className="relative pt-4 border-t border-[#263340] space-y-1.5 font-mono text-[11px] text-[#A3D9B1]">
            <div>• {t('authModal.trust1')}</div>
            <div>• {t('authModal.trust2')}</div>
            <div>• {t('authModal.trust3')}</div>
          </div>
        </div>

        {/* Auth Form Sheet */}
        <div className="md:col-span-7 space-y-4">
          <div className="flex border-b border-[var(--rule)]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                resetMessages();
              }}
              className={`flex-1 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'border-[var(--survey-green)] text-[var(--survey-green)]'
                  : 'border-transparent text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {t('authModal.signInTab')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                resetMessages();
              }}
              className={`flex-1 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'border-[var(--survey-green)] text-[var(--survey-green)]'
                  : 'border-transparent text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {t('authModal.registerTab')}
            </button>
          </div>

          {error && (
            <Notice variant="danger" title={t('common.error')}>
              {error}
            </Notice>
          )}

          {successMsg && (
            <Notice variant="success" title={t('common.success')}>
              {successMsg}
            </Notice>
          )}

          {mode === 'forgot' ? (
            <form onSubmit={handleForgotSubmit} className="space-y-3" noValidate>
              <div className="p-3 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)] text-xs text-[var(--ink-2)] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[var(--survey-green)] shrink-0" />
                <span>
                  {forgotStep === 'request' && t('authModal.forgotStep1Hint')}
                  {forgotStep === 'verify' && t('authModal.forgotStep2Hint')}
                  {forgotStep === 'reset' && t('authModal.forgotStep3Hint')}
                </span>
              </div>

              {forgotStep === 'request' && (
                <div>
                  <label htmlFor="forgot-email" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.emailLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="forgot-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@city.gov"
                      className="w-full pl-9 pr-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      required
                    />
                  </div>
                </div>
              )}

              {forgotStep === 'verify' && (
                <div>
                  <label htmlFor="forgot-otp" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.otpLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <input
                    id="forgot-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full px-3 py-2 min-h-[42px] text-sm font-mono tracking-widest bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    required
                  />
                </div>
              )}

              {forgotStep === 'reset' && (
                <>
                  <div>
                    <label htmlFor="forgot-new-pw" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('authModal.newPasswordLabel')} <span className="text-[var(--brick)]">*</span>
                    </label>
                    <input
                      id="forgot-new-pw"
                      type="password"
                      value={newResetPassword}
                      onChange={(e) => setNewResetPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="forgot-confirm-pw" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('authModal.confirmPasswordLabel')} <span className="text-[var(--brick)]">*</span>
                    </label>
                    <input
                      id="forgot-confirm-pw"
                      type="password"
                      value={confirmResetPassword}
                      onChange={(e) => setConfirmResetPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      required
                    />
                  </div>
                </>
              )}

              <div className="pt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setForgotStep('request');
                    resetMessages();
                  }}
                  className="text-xs text-[var(--survey-green)] hover:underline cursor-pointer"
                >
                  {t('authModal.backToSignIn')}
                </button>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={onClose}>
                    {t('common.cancel')}
                  </Button>
                  <Button type="submit" variant="primary" size="sm" loading={submitting}>
                    {forgotStep === 'request' && t('authModal.sendOtpBtn')}
                    {forgotStep === 'verify' && t('authModal.verifyOtpBtn')}
                    {forgotStep === 'reset' && t('authModal.resetPasswordBtn')}
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3" noValidate>
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-fullname" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.fullNameLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <div className="relative">
                    <UserPlus className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-fullname"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={t('authModal.fullNamePlaceholder')}
                      className="w-full pl-9 pr-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-phone" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.phoneLabel')}
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={t('authModal.phonePlaceholder')}
                      className="w-full pl-9 pr-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                {t('authModal.emailLabel')} <span className="text-[var(--brick)]">*</span>
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="citizen@nyc.net"
                  className="w-full pl-9 pr-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                {t('authModal.passwordLabel')} <span className="text-[var(--brick)]">*</span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-11 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? t('authModal.hidePassword') : t('authModal.showPassword')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-confirm-password" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('authModal.confirmPasswordLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-3 py-2 min-h-[42px] text-xs bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      required
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2 text-xs text-[var(--ink-2)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={acceptTerms}
                    onChange={(e) => setAcceptTerms(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>{t('authModal.termsLabel')}</span>
                </label>
              </>
            )}

            {mode === 'login' && (
              <div className="flex items-center justify-between text-xs pt-0.5">
                <label className="flex items-center gap-2 text-[var(--ink-2)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>{t('authModal.rememberMeLabel')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setForgotStep('request');
                    resetMessages();
                  }}
                  className="text-[var(--survey-green)] hover:underline cursor-pointer"
                >
                  {t('authModal.forgotPasswordBtn')}
                </button>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={submitting}>
                {mode === 'login' ? t('authModal.signInBtn') : t('authModal.registerBtn')}
              </Button>
            </div>
          </form>
          )}
        </div>
      </div>
    </Modal>
  );
}
