import React, { useState } from 'react';
import { AudioWaveform, ShieldCheck, Moon, Sun, ArrowRight, AlertCircle } from 'lucide-react';
import { isFirebaseConfigured, signInWithGoogle } from '../firebase.ts';

interface SignInViewProps {
  darkMode: boolean;
  onToggleDark: () => void;
  onEnterPreview: () => void;
}

export const SignInView: React.FC<SignInViewProps> = ({
  darkMode,
  onToggleDark,
  onEnterPreview,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('popup-closed-by-user')) {
        setErrorMsg('Sign-in popup was closed before completing authentication.');
      } else {
        setErrorMsg(`Google authentication failed: ${raw}`);
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col justify-between">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center">
            <AudioWaveform className="w-5 h-5" />
          </div>
          <div>
            <span className="font-semibold text-base tracking-tight block leading-none">
              YantraVoice
            </span>
            <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
              TERMINAL HMI-BAY-01
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleDark}
          aria-label="Toggle color theme"
          className="h-10 w-10 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111827] flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white transition-colors cursor-pointer"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-[440px] bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-8 sm:p-10 space-y-7">
          <div className="space-y-2.5">
            <p className="text-xs font-mono uppercase tracking-wider text-[#1D4ED8] dark:text-[#60A5FA]">
              Plant Maintenance Voice Copilot
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              Operator Terminal Sign-In
            </h1>
            <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
              Hands-free multilingual fault diagnosis, verified LOTO safety steps, and two-step
              CMMS work-order staging for factory maintenance teams.
            </p>
          </div>

          <div className="border-t border-b border-[#E2E8F0] dark:border-[#1E293B] py-4 space-y-2 text-xs text-[#475569] dark:text-[#94A3B8]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
              <span>
                Designed for <strong className="text-[#0F172A] dark:text-[#F8FAFC]">plant-issued ruggedized bay terminals &amp; industrial headsets</strong>. Personal mobile phones are prohibited on the shop floor.
              </span>
            </div>
            <p className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8] pl-6">
              {isFirebaseConfigured
                ? 'Owner-scoped Firestore CMMS · Verified Google SSO · 4 Pre-Loaded Plant Assets'
                : 'Local Terminal Mode · Live Voice & 30-Query Eval Active · 4 Pre-Loaded Plant Assets'}
            </p>
          </div>

          {!isFirebaseConfigured && (
            <div className="rounded-lg border border-[#1D4ED8]/25 bg-[#1D4ED8]/5 px-4 py-3 text-xs text-[#1E3A8A] dark:text-[#93C5FD]">
              Firebase Web config is not present in this workspace (excluded via <span className="font-mono">.gitignore</span>). Launch the terminal in local mode below, or supply <span className="font-mono">VITE_FIREBASE_*</span> variables to enable Google SSO &amp; Firestore sync.
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-3 text-xs text-[#DC2626] flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-3">
            {isFirebaseConfigured ? (
              <>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={handleGoogleSignIn}
                  className="w-full h-13 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white font-medium text-sm flex items-center justify-center gap-3 transition-colors cursor-pointer"
                >
                  <span>{signingIn ? 'Authenticating Terminal…' : 'Sign in with Google'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onEnterPreview}
                  className="w-full h-11 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] transition-colors cursor-pointer"
                >
                  Inspect Terminal Preview (Read-Only)
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onEnterPreview}
                className="w-full h-13 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-medium text-sm flex items-center justify-center gap-3 transition-colors cursor-pointer"
              >
                <span>Open Plant Terminal Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-4 text-center text-xs font-mono text-[#64748B] dark:text-[#64748B]">
        Tier A Validated: Hindi/Hinglish · Tamil/Tanglish · Marathi · Indian English · Strict Retrieved-Only LOTO Grounding
      </footer>
    </div>
  );
};
