import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Eye, EyeOff, Lock, Mail, User as UserIcon } from 'lucide-react';
import { auth, createAppleProvider, googleProvider, syncUserProfileDocs } from '../firebase';
import { AlteoLogoMark } from './Icons';

interface AuthScreenProps {
  accentColorHex: string;
  onContinueAsGuest?: () => void;
}

function formatAuthError(err: unknown): { message: string; consoleHint?: string } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return {
      message: 'This sign-in method is not enabled yet in Firebase Authentication.',
      consoleHint:
        'Open Firebase Console -> Authentication -> Sign-in method, and enable Email/Password and Apple sign-in providers.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    return {
      message: 'This domain is not authorized for OAuth popups yet.',
      consoleHint:
        'Add this app domain under Firebase Console -> Authentication -> Settings -> Authorized domains.',
    };
  }
  if (code === 'auth/popup-closed-by-user') {
    return { message: 'Sign-in popup was closed before completing.' };
  }
  if (code === 'auth/email-already-in-use') {
    return { message: 'An account with this email already exists. Try logging in instead.' };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return { message: 'Invalid email or password. Please check your credentials and try again.' };
  }
  if (code === 'auth/weak-password') {
    return { message: 'Password must be at least 6 characters long.' };
  }
  if (code === 'auth/invalid-email') {
    return { message: 'Please enter a valid email address.' };
  }
  return { message: msg || 'Authentication failed. Please try again.' };
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ accentColorHex, onContinueAsGuest }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; consoleHint?: string } | null>(
    null
  );
  const [notice, setNotice] = useState<string | null>(null);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorState(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorState({ message: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      setErrorState({ message: 'Password must be at least 6 characters.' });
      return;
    }
    if (mode === 'signup' && !displayName.trim()) {
      setErrorState({ message: 'Please enter a creator name or handle.' });
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 64) });
        await sendEmailVerification(cred.user).catch(() => {});
        await syncUserProfileDocs(cred.user).catch(() => {});
      } else {
        const cred = await signInWithEmailAndPassword(auth, trimmedEmail, password);
        await syncUserProfileDocs(cred.user).catch(() => {});
      }
    } catch (err) {
      setErrorState(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppleSignIn = async () => {
    setErrorState(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, createAppleProvider());
      await syncUserProfileDocs(cred.user).catch(() => {});
    } catch (err) {
      setErrorState(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorState(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await syncUserProfileDocs(cred.user).catch(() => {});
    } catch (err) {
      setErrorState(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrorState(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorState({ message: 'Enter your account email first to send a password reset link.' });
      return;
    }
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setNotice(`Password reset email sent to ${trimmedEmail}.`);
    } catch (err) {
      setErrorState(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="h-full w-full flex flex-col bg-[#080a0e] text-[#e6e8ec] overflow-y-auto select-none">
      {/* Minimal Single-Row Header */}
      <header className="h-14 px-6 border-b border-white/[0.05] bg-[#080a0e]/85 backdrop-blur-md flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <AlteoLogoMark className="w-5 h-5 text-[#22d3ee]" />
          <span className="text-[13.5px] font-medium tracking-[-0.01em] text-white whitespace-nowrap">
            Alteo Studio
          </span>
        </div>
        <span className="text-[12px] text-slate-400 font-normal">Account Required</span>
      </header>

      {/* Main Centered Auth Container */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8 relative">
        <div className="animate-card-in w-full max-w-[400px] rounded-2xl border border-white/[0.06] bg-[#0d1017]/95 p-7 sm:p-8 space-y-6 shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
          <div className="space-y-1.5">
            <h1 className="text-[22px] font-medium tracking-[-0.02em] leading-snug text-white">
              {mode === 'login' ? 'Sign in to Alteo' : 'Create your account'}
            </h1>
            <p className="text-[13px] font-normal text-slate-400 leading-relaxed">
              Edit compositions, apply effects, and sync assets across the studio library.
            </p>
          </div>

          {/* Clean Underline Tab Switcher */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="flex items-center gap-6 border-b border-white/[0.06]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setErrorState(null);
                setNotice(null);
              }}
              className={`relative pb-2.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Log In
              {mode === 'login' && (
                <span
                  style={{ backgroundColor: accentColorHex }}
                  className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full"
                />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => {
                setMode('signup');
                setErrorState(null);
                setNotice(null);
              }}
              className={`relative pb-2.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Create Account
              {mode === 'signup' && (
                <span
                  style={{ backgroundColor: accentColorHex }}
                  className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full"
                />
              )}
            </button>
          </div>

          {/* Primary Federated Sign-In: Apple ID & Google */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleAppleSignIn}
              aria-label="Sign in with Apple ID"
              className="w-full h-10 px-4 rounded-lg bg-white text-black text-[13px] font-medium flex items-center justify-center gap-2 hover:bg-slate-100 disabled:opacity-50 transition-[background-color,transform] duration-150 active:scale-[0.99] whitespace-nowrap"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
                <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
              </svg>
              <span>Continue with Apple</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleSignIn}
              aria-label="Continue with Google"
              className="w-full h-10 px-4 rounded-lg bg-white/[0.04] border border-white/[0.07] text-slate-200 text-[13px] font-medium flex items-center justify-center gap-2 hover:bg-white/[0.08] hover:text-white disabled:opacity-50 transition-[background-color,transform] duration-150 active:scale-[0.99] whitespace-nowrap"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11.5px] text-slate-500">
            <div className="flex-1 h-px bg-white/[0.06]" />
            <span>or use email</span>
            <div className="flex-1 h-px bg-white/[0.06]" />
          </div>

          {/* Email & Password Form */}
          <form onSubmit={handleEmailAuth} className="space-y-4" noValidate>
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-display-name" className="block text-[12px] font-medium text-slate-300">
                  Creator Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-display-name"
                    type="text"
                    required
                    maxLength={64}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. luke.ffx"
                    className="w-full h-10 pl-9 pr-3.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[13px] text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/65 focus:bg-white/[0.05] transition-colors"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-[12px] font-medium text-slate-300">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-10 pl-9 pr-3.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[13px] text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/65 focus:bg-white/[0.05] transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="auth-password" className="block text-[12px] font-medium text-slate-300">
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="text-[11.5px] text-cyan-300/90 hover:text-cyan-200 hover:underline transition-colors"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full h-10 pl-9 pr-10 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[13px] text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/65 focus:bg-white/[0.05] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white rounded-md transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {errorState && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200 space-y-1"
              >
                <p className="font-medium">{errorState.message}</p>
                {errorState.consoleHint && (
                  <p className="text-[11px] text-red-300/90">{errorState.consoleHint}</p>
                )}
              </div>
            )}

            {notice && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{ backgroundColor: accentColorHex }}
              className="w-full h-10 rounded-lg text-[13px] font-medium text-black hover:brightness-110 disabled:opacity-50 transition-[filter,transform] duration-150 active:scale-[0.99]"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Log In with Email'
                  : 'Create Account'}
            </button>

            {onContinueAsGuest && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onContinueAsGuest}
                  className="w-full h-9 rounded-lg border border-white/10 bg-white/[0.03] text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.07] transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>Continue as Guest</span>
                  <span className="text-[10px] text-slate-500 font-mono">(Offline / Demo Studio)</span>
                </button>
              </div>
            )}
          </form>
        </div>
      </main>
    </div>
  );
};
