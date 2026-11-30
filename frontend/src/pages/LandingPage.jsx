import React, { useState, useEffect } from 'react';
import {
  Clock,
  BarChart3,
  ArrowRight,
  ShieldCheck,
  MapPin,
  LogIn,
  UserPlus,
  Camera,
  Mic,
  Languages,
  CopyCheck,
  Briefcase,
  Award,
  CheckCircle2,
  Menu,
  X
} from 'lucide-react';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import AuthModal from '../components/ui/AuthModal';
import { useLanguage } from '../i18n';

export default function LandingPage({ onAuthenticated, initialAuthMode = null }) {
  const { lang, setLanguage, t, tList } = useLanguage();
  const [authModalOpen, setAuthModalOpen] = useState(Boolean(initialAuthMode));
  const [authMode, setAuthMode] = useState(initialAuthMode || 'login');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (initialAuthMode) {
      setAuthMode(initialAuthMode);
      setAuthModalOpen(true);
    }
  }, [initialAuthMode]);

  const openAuth = (mode) => {
    setAuthMode(mode);
    setAuthModalOpen(true);
    setMobileNavOpen(false);
  };

  const scrollToSection = (id) => {
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const navLinks = [
    { id: 'hero', label: t('landingPublic.navHome') },
    { id: 'about', label: t('landingPublic.navAbout') },
    { id: 'how-it-works', label: t('landingPublic.navHowItWorks') },
    { id: 'features', label: t('landingPublic.navFeatures') },
    { id: 'impact', label: t('landingPublic.navImpact') },
    { id: 'help', label: t('landingPublic.navHelp') },
  ];

  const steps = [
    { num: '01', title: t('landingPublic.step1Title'), desc: t('landingPublic.step1Desc') },
    { num: '02', title: t('landingPublic.step2Title'), desc: t('landingPublic.step2Desc') },
    { num: '03', title: t('landingPublic.step3Title'), desc: t('landingPublic.step3Desc') },
    { num: '04', title: t('landingPublic.step4Title'), desc: t('landingPublic.step4Desc') },
    { num: '05', title: t('landingPublic.step5Title'), desc: t('landingPublic.step5Desc') },
    { num: '06', title: t('landingPublic.step6Title'), desc: t('landingPublic.step6Desc') },
  ];

  const features = [
    { icon: Clock, title: t('landingPublic.f1Title'), desc: t('landingPublic.f1Desc'), tone: 'text-[var(--survey-green)] bg-[var(--survey-green)]/10' },
    { icon: CopyCheck, title: t('landingPublic.f2Title'), desc: t('landingPublic.f2Desc'), tone: 'text-[#8A5A00] bg-[var(--ochre)]/15' },
    { icon: MapPin, title: t('landingPublic.f3Title'), desc: t('landingPublic.f3Desc'), tone: 'text-[var(--survey-green)] bg-[var(--survey-green)]/10' },
    { icon: ShieldCheck, title: t('landingPublic.f4Title'), desc: t('landingPublic.f4Desc'), tone: 'text-[var(--leaf)] bg-[var(--leaf)]/10' },
    { icon: Camera, title: t('landingPublic.f5Title'), desc: t('landingPublic.f5Desc'), tone: 'text-[var(--brick)] bg-[var(--brick)]/10' },
    { icon: Briefcase, title: t('landingPublic.f6Title'), desc: t('landingPublic.f6Desc'), tone: 'text-[var(--survey-green)] bg-[var(--survey-green)]/10' },
    { icon: BarChart3, title: t('landingPublic.f7Title'), desc: t('landingPublic.f7Desc'), tone: 'text-[var(--ink)] bg-[var(--paper)]' },
    { icon: Award, title: t('landingPublic.f8Title'), desc: t('landingPublic.f8Desc'), tone: 'text-[#8A5A00] bg-[var(--ochre)]/15' },
    { icon: Languages, title: t('landingPublic.f9Title'), desc: t('landingPublic.f9Desc'), tone: 'text-[var(--survey-green)] bg-[var(--survey-green)]/10' },
    { icon: Mic, title: t('landingPublic.f10Title'), desc: t('landingPublic.f10Desc'), tone: 'text-[var(--brick)] bg-[var(--brick)]/10' },
  ];

  const citizenPoints = tList('landingPublic.citizenPoints');
  const workerPoints = tList('landingPublic.workerPoints');
  const adminPoints = tList('landingPublic.adminPoints');

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col">
      {/* Dedicated Public Navigation Header */}
      <header className="border-b border-[var(--rule)] bg-[var(--sheet)] sticky top-0 z-40">
        <div className="max-w-[1260px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => scrollToSection('hero')}
            className="flex items-center gap-2.5 text-left cursor-pointer shrink-0"
          >
            <div className="w-8 h-8 rounded-[2px] bg-[var(--survey-green)] border border-[var(--rule)] flex items-center justify-center text-white font-serif text-lg font-bold">
              U
            </div>
            <span className="font-serif text-sm sm:text-base text-[var(--ink)] leading-tight max-w-[190px] sm:max-w-none truncate">
              {t('common.appName')}
            </span>
          </button>

          {/* Desktop Section Links */}
          <nav aria-label="Public navigation" className="hidden lg:flex items-center gap-5 text-xs font-medium text-[var(--ink-2)]">
            {navLinks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="hover:text-[var(--survey-green)] transition-colors cursor-pointer whitespace-nowrap"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Language Switcher + Auth Actions */}
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLanguage('en')}
                className={`px-2 py-1 rounded-[2px] transition-colors cursor-pointer ${
                  lang === 'en' ? 'bg-[var(--survey-green)] text-white' : 'text-[var(--ink)] hover:bg-[var(--sheet)]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLanguage('hi')}
                className={`px-2 py-1 rounded-[2px] transition-colors cursor-pointer ${
                  lang === 'hi' ? 'bg-[var(--survey-green)] text-white' : 'text-[var(--ink)] hover:bg-[var(--sheet)]'
                }`}
              >
                हिन्दी
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => openAuth('login')} icon={LogIn}>
                {t('landingPublic.loginBtn')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => openAuth('register')} icon={UserPlus}>
                {t('landingPublic.registerBtn')}
              </Button>
            </div>

            {/* Mobile menu toggle */}
            <button
              type="button"
              aria-label={mobileNavOpen ? t('nav.closeMenu') : t('nav.openMenu')}
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[4px] border border-[var(--rule)] text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Public Menu Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-[var(--rule)] bg-[var(--sheet)] px-4 py-4 space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs font-medium text-[var(--ink)]">
              {navLinks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="text-left px-3 py-2 rounded-[4px] bg-[var(--paper)] border border-[var(--rule)] hover:border-[var(--survey-green)] cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[var(--rule)]">
              <Button variant="outline" size="sm" className="w-full" onClick={() => openAuth('login')} icon={LogIn}>
                {t('landingPublic.loginBtn')}
              </Button>
              <Button variant="primary" size="sm" className="w-full" onClick={() => openAuth('register')} icon={UserPlus}>
                {t('landingPublic.registerBtn')}
              </Button>
            </div>
          </div>
        )}
      </header>

      {/* A. Hero Section */}
      <section id="hero" className="relative py-12 md:py-20 border-b border-[var(--rule)] bg-[var(--sheet)] overflow-hidden">
        <svg
          className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.065] text-[var(--survey-green)] survey-contour-draw"
          viewBox="0 0 1200 500"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M-50 380 C 200 300, 400 440, 700 320 S 1050 200, 1250 280" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M-50 320 C 220 240, 420 390, 720 260 S 1070 150, 1250 220" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M-50 260 C 250 180, 450 330, 750 200 S 1090 100, 1250 160" fill="none" stroke="currentColor" strokeWidth="1" />
          <path d="M-50 440 C 180 370, 390 480, 680 380 S 1040 270, 1250 340" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>

        <div className="relative max-w-[1260px] mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-[2px] bg-[var(--paper)] border border-[var(--rule)] text-xs font-mono text-[var(--survey-green)]">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--survey-green)]" />
                <span>{t('landing.systemBadge')}</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-normal font-serif text-[var(--ink)] leading-[1.14]">
                {t('landingPublic.heroTitle')}
              </h1>

              <p className="text-base sm:text-lg text-[var(--ink-2)] leading-relaxed max-w-2xl">
                {t('landingPublic.heroSubtitle')}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <Button variant="primary" size="lg" onClick={() => openAuth('register')} icon={ArrowRight}>
                  {t('landingPublic.ctaSubmit')}
                </Button>
                <Button variant="outline" size="lg" onClick={() => scrollToSection('how-it-works')}>
                  {t('landingPublic.ctaExplore')}
                </Button>
                <Button variant="ghost" size="lg" onClick={() => openAuth('login')} icon={LogIn}>
                  {t('landingPublic.ctaAuth')}
                </Button>
              </div>

              <div className="pt-6 border-t border-[var(--rule)] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-[var(--ink-2)]">
                <div>
                  <span className="font-semibold text-[var(--ink)] block">{t('landing.bullet1Title')}</span>
                  <span>{t('landing.bullet1Desc')}</span>
                </div>
                <div>
                  <span className="font-semibold text-[var(--ink)] block">{t('landing.bullet2Title')}</span>
                  <span>{t('landing.bullet2Desc')}</span>
                </div>
                <div>
                  <span className="font-semibold text-[var(--ink)] block">{t('landing.bullet3Title')}</span>
                  <span>{t('landing.bullet3Desc')}</span>
                </div>
              </div>
            </div>

            {/* Right Column: Civic Workflow Preview Card */}
            <div className="lg:col-span-5">
              <div className="bg-[var(--sheet)] border border-[var(--survey-green)] rounded-[4px] p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-[var(--rule)]">
                  <div>
                    <span className="font-mono text-[10px] font-semibold text-[var(--ink-2)] uppercase tracking-wider block">
                      {t('citizenUpgrade.landingPreviewBadge')}
                    </span>
                    <span className="text-sm font-serif font-bold text-[var(--ink)]">
                      {t('citizenUpgrade.landingPreviewTitle')}
                    </span>
                  </div>
                  <Badge variant="muted">{t('citizenUpgrade.landingPreviewTag')}</Badge>
                </div>

                <div className="p-4 bg-[var(--paper)] rounded-[4px] border border-[var(--rule)]">
                  <span className="text-xs text-[var(--ink-2)] block font-medium">
                    {t('citizenUpgrade.landingPreviewEstLabel')}
                  </span>
                  <div className="text-3xl font-serif font-normal text-[var(--survey-green)] tabular-nums mt-1">
                    {t('citizenUpgrade.landingPreviewEstValue')}
                  </div>
                  <span className="text-xs text-[var(--ink-2)] block mt-1">
                    {t('citizenUpgrade.landingPreviewEstSub')}
                  </span>
                  <div className="mt-2.5 pt-2 border-t border-[var(--rule)] text-[11px] text-[#8A5A00] font-medium">
                    {t('citizenUpgrade.landingPreviewNote')}
                  </div>
                </div>

                <img
                  src="/civic-operations.jpg"
                  alt="Municipal civic service coordination"
                  className="w-full h-40 object-cover rounded-[4px] border border-[var(--rule)]"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* About Section */}
      <section id="about" className="py-12 max-w-[1260px] mx-auto px-4 sm:px-6 w-full">
        <div className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-6 sm:p-8 space-y-3">
          <span className="font-mono text-xs text-[var(--survey-green)] block">
            {t('landingPublic.aboutTag')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--ink)]">
            {t('landingPublic.aboutTitle')}
          </h2>
          <p className="text-sm text-[var(--ink-2)] leading-relaxed max-w-4xl">
            {t('landingPublic.aboutBody')}
          </p>
        </div>
      </section>

      {/* B. How It Works (6-stage workflow) */}
      <section id="how-it-works" className="py-14 bg-[var(--paper)] border-y border-[var(--rule)]">
        <div className="max-w-[1260px] mx-auto px-4 sm:px-6">
          <div className="max-w-xl mb-10">
            <span className="font-mono text-xs text-[var(--survey-green)] block">
              {t('landingPublic.howTag')}
            </span>
            <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--ink)] mt-1">
              {t('landingPublic.howTitle')}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {steps.map((s, idx) => (
              <div
                key={s.num}
                className={`p-5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] ${
                  idx === 0 ? 'border-t-2 border-t-[var(--survey-green)]' : ''
                }`}
              >
                <span className="font-mono text-lg font-semibold text-[var(--survey-green)] block mb-2">
                  {s.num}
                </span>
                <h3 className="text-sm font-serif font-semibold text-[var(--ink)] mb-1.5">{s.title}</h3>
                <p className="text-xs text-[var(--ink-2)] leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* C. Platform Features */}
      <section id="features" className="py-14 max-w-[1260px] mx-auto px-4 sm:px-6 w-full">
        <div className="max-w-2xl mb-10">
          <span className="font-mono text-xs text-[var(--survey-green)] block">
            {t('landingPublic.featuresTag')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--ink)] mt-1">
            {t('landingPublic.featuresTitle')}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {features.map((f) => {
            const Icon = f.icon;
            return (
              <div key={f.title} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-4 space-y-2.5">
                <div className={`w-8 h-8 rounded-[4px] flex items-center justify-center ${f.tone}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-serif font-semibold text-[var(--ink)]">{f.title}</h3>
                <p className="text-xs text-[var(--ink-2)] leading-relaxed">{f.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* D / E / F. Citizen Benefits, Field Worker Process, Administrative Transparency */}
      <section className="py-14 bg-[var(--paper)] border-y border-[var(--rule)]">
        <div className="max-w-[1260px] mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-8">
            <span className="font-mono text-xs text-[var(--survey-green)] block">
              {t('landingPublic.rolesTag')}
            </span>
            <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--ink)] mt-1">
              {t('landingPublic.rolesTitle')}
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {[
              { title: t('landingPublic.citizenTitle'), items: citizenPoints },
              { title: t('landingPublic.workerTitle'), items: workerPoints },
              { title: t('landingPublic.adminTitle'), items: adminPoints },
            ].map((col) => (
              <div key={col.title} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-5 space-y-3">
                <h3 className="text-base font-serif font-semibold text-[var(--ink)] pb-2 border-b border-[var(--rule)]">
                  {col.title}
                </h3>
                <ul className="space-y-2 text-xs text-[var(--ink-2)]">
                  {col.items.map((pt) => (
                    <li key={pt} className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--survey-green)] shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* G. Community Impact & Help */}
      <section id="impact" className="py-14 max-w-[1260px] mx-auto px-4 sm:px-6 w-full space-y-6">
        <div className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] p-6 sm:p-8 space-y-3">
          <span className="font-mono text-xs text-[var(--survey-green)] block">
            {t('landingPublic.impactTag')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--ink)]">
            {t('landingPublic.impactTitle')}
          </h2>
          <p className="text-sm text-[var(--ink-2)] leading-relaxed max-w-4xl">
            {t('landingPublic.impactBody')}
          </p>
        </div>

        <div id="help" className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
          <div className="p-5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] space-y-1.5">
            <span className="font-mono text-[10px] text-[var(--survey-green)] block">{t('landingPublic.helpTag')}</span>
            <h3 className="font-serif text-base font-semibold text-[var(--ink)]">{t('landingPublic.helpTitle')}</h3>
            <p className="text-[var(--ink-2)] leading-relaxed">{t('landingPublic.helpDesc')}</p>
          </div>
          <div className="p-5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] space-y-1.5">
            <h3 className="font-serif text-base font-semibold text-[var(--ink)]">{t('landingPublic.privacyTitle')}</h3>
            <p className="text-[var(--ink-2)] leading-relaxed">{t('landingPublic.privacyDesc')}</p>
          </div>
          <div className="p-5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] space-y-1.5">
            <h3 className="font-serif text-base font-semibold text-[var(--ink)]">{t('landingPublic.termsTitle')}</h3>
            <p className="text-[var(--ink-2)] leading-relaxed">{t('landingPublic.termsDesc')}</p>
          </div>
        </div>
      </section>

      {/* H. Public Footer */}
      <footer className="border-t border-[var(--rule)] bg-[var(--sheet)] py-8 mt-auto">
        <div className="max-w-[1260px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="space-y-1 text-center md:text-left">
            <p className="text-sm font-serif font-semibold text-[var(--ink)]">
              {t('common.appName')}
            </p>
            <p className="text-xs text-[var(--ink-2)]">
              {t('citizenUpgrade.landingFooterNote')}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-[var(--ink-2)]">
            <button type="button" onClick={() => scrollToSection('about')} className="hover:text-[var(--ink)] cursor-pointer">
              {t('landingPublic.navAbout')}
            </button>
            <button type="button" onClick={() => scrollToSection('how-it-works')} className="hover:text-[var(--ink)] cursor-pointer">
              {t('landingPublic.navHowItWorks')}
            </button>
            <button type="button" onClick={() => scrollToSection('help')} className="hover:text-[var(--ink)] cursor-pointer">
              {t('landingPublic.navHelp')}
            </button>
            <button type="button" onClick={() => openAuth('login')} className="hover:text-[var(--ink)] cursor-pointer">
              {t('landingPublic.loginBtn')}
            </button>
            <button type="button" onClick={() => openAuth('register')} className="hover:text-[var(--ink)] cursor-pointer">
              {t('landingPublic.registerBtn')}
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(role) => onAuthenticated && onAuthenticated(role)}
      />
    </div>
  );
}
