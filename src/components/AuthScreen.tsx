import { useState, type FormEvent } from 'react';
import {
  BellRing,
  Clock3,
  Download,
  Eye,
  EyeOff,
  Heart,
  LoaderCircle,
  Sparkles,
  Star,
  Tv,
} from 'lucide-react';
import { api, errorMessage } from '../api';
import { makeAvatar } from '../lib/avatars';
import type { Meta, ToastTone } from '../types';
import { AvatarPicker } from './AvatarPicker';

interface AuthScreenProps {
  meta: Meta;
  onAuthed: () => Promise<void>;
  pushToast: (message: string, tone?: ToastTone) => void;
}

type AuthTab = 'signin' | 'signup';
type ResetMethod = 'email' | 'code';

const PREVIEW_FRIENDS = [
  { name: 'Luna Rae', login: 'lunarae', seed: 0, liveFor: '2:14:08', game: 'Minecraft' },
  { name: 'Mossy Mic', login: 'mossy_mic', seed: 2, liveFor: '5:38:12', game: 'Stardew Valley' },
  { name: 'Pixel Pilot', login: 'pixelpilot', seed: 5, liveFor: '0:47:31', game: 'Valorant' },
];

const RESET_SENT_MESSAGE =
  'If that account has an email address, a reset link is on its way. Check your inbox and spam folder.';

function readResetToken() {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('reset') || '';
}

export function AuthScreen({ meta, onAuthed, pushToast }: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>('signin');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [resetMethod, setResetMethod] = useState<ResetMethod | null>(null);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetToken] = useState(readResetToken);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [avatarSeed, setAvatarSeed] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const switchTab = (next: AuthTab) => {
    if (busy) return;
    setTab(next);
    setResetMethod(null);
    setResetIdentifier('');
    setResetSent(false);
    setRecoveryCode('');
    setNewPassword('');
    setError('');
  };

  const chooseResetMethod = (method: ResetMethod) => {
    if (busy) return;
    setResetMethod(method);
    setResetSent(false);
    setError('');
  };

  const leaveResetLink = () => {
    window.history.replaceState({}, '', window.location.pathname);
    window.location.reload();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');

    if (resetToken) {
      if (newPassword.length < 8) {
        setError('New passwords need at least 8 characters.');
        return;
      }
      setBusy(true);
      try {
        await api('/auth/password-reset/confirm', {
          method: 'POST',
          body: { token: resetToken, newPassword },
        });
        window.history.replaceState({}, '', window.location.pathname);
        await onAuthed();
        pushToast('Password updated. You are signed in.', 'success');
      } catch (submitError) {
        setError(errorMessage(submitError));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (resetMethod === 'email') {
      if (!resetIdentifier.trim()) {
        setError('Enter your username or email address.');
        return;
      }
      setBusy(true);
      setResetSent(false);
      try {
        await api('/auth/password-reset/request', {
          method: 'POST',
          body: { identifier: resetIdentifier },
        });
        setResetSent(true);
      } catch (submitError) {
        setError(errorMessage(submitError));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (resetMethod === 'code') {
      if (!username.trim() || !recoveryCode.trim()) {
        setError('Fill in your username and recovery code.');
        return;
      }
      if (newPassword.length < 8) {
        setError('New passwords need at least 8 characters.');
        return;
      }
      setBusy(true);
      try {
        await api('/auth/recovery', {
          method: 'POST',
          body: { username, code: recoveryCode, newPassword },
        });
        await onAuthed();
        pushToast('Password updated. You are signed in.', 'success');
      } catch (submitError) {
        setError(errorMessage(submitError));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (tab === 'signup' && !displayName.trim()) {
      setError('Add a display name so friends know who you are.');
      return;
    }
    if (!username.trim() || !password) {
      setError('Fill in your username and password.');
      return;
    }
    setBusy(true);
    try {
      if (tab === 'signin') {
        await api('/auth/login', { method: 'POST', body: { username, password } });
      } else {
        await api('/auth/register', {
          method: 'POST',
          body: { username, displayName, email, password, avatarSeed },
        });
      }
      await onAuthed();
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setError('');
    setBusy(true);
    try {
      await api('/auth/demo', { method: 'POST' });
      await onAuthed();
      pushToast('Welcome to the demo! Try Watch, search, sorting and the demo alerts.', 'success');
    } catch (demoError) {
      setError(errorMessage(demoError));
      setBusy(false);
    }
  };

  const heading = resetToken
    ? 'Choose a new password'
    : resetMethod
      ? 'Reset your password'
      : tab === 'signin'
        ? 'Welcome back'
        : 'Make yourself at home';
  const subtitle = resetToken
    ? 'Enter a new password for your account. You will be signed in after you save it.'
    : resetMethod === 'email'
      ? 'Enter your username or email and we will send you a reset link.'
      : resetMethod === 'code'
        ? 'Enter your recovery code to set a new password.'
        : tab === 'signin'
          ? 'Sign in to pick up your watchlist where you left off.'
          : 'Create an account for your own list, favorites and alerts.';

  return (
    <div className="auth-shell">
      <div className="auth-orb auth-orb-one" aria-hidden="true" />
      <div className="auth-orb auth-orb-two" aria-hidden="true" />

      <div className="auth-panel">
        <section className="auth-hero" aria-label="About Hanging Out">
          <div className="auth-brand">
            <span className="brand-mark brand-mark-large" aria-hidden="true">
              <Heart size={24} fill="currentColor" strokeWidth={2.4} />
            </span>
            <span>
              <span className="brand-name">Hanging Out</span>
              <span className="brand-tag">Twitch watchlist</span>
            </span>
          </div>

          <div className="auth-hero-copy">
            <p className="hero-kicker">
              <Sparkles size={15} /> Your cozy corner of Twitch
            </p>
            <h1>Never lose track of your comfort streamers.</h1>
            <p className="hero-text">
              Keep your favorite channels in one soft little place. See who is live, how long they have been on, and
              jump in when you are ready.
            </p>
          </div>

          <div className="hero-preview" aria-hidden="true">
            <div className="hero-preview-head">
              <span>
                <span className="preview-live-dot" /> Live right now
              </span>
              <span className="hero-preview-count">5 friends</span>
            </div>
            {PREVIEW_FRIENDS.map((friend) => (
              <div className="hero-preview-row" key={friend.login}>
                <div className="avatar-ring avatar-ring-live">
                  <img src={makeAvatar(friend.name, friend.seed)} alt="" />
                </div>
                <div className="hero-preview-text">
                  <strong>{friend.name}</strong>
                  <span>{friend.game}</span>
                </div>
                <div className="hero-preview-time">
                  <span className="preview-live-dot" />
                  <span className="hero-time">{friend.liveFor}</span>
                </div>
              </div>
            ))}
          </div>

          <ul className="hero-features">
            <li>
              <Clock3 size={15} /> Live timers
            </li>
            <li>
              <Download size={15} /> Import follows
            </li>
            <li>
              <BellRing size={15} /> Favorites alerts
            </li>
            <li>
              <Star size={15} /> Your layout
            </li>
          </ul>
        </section>

        <section className="auth-card" aria-label="Sign in or create an account">
          <div className="auth-card-top">
            <span className="auth-badge">
              {meta.mode === 'demo' ? (
                <>
                  <Sparkles size={13} /> Demo preview
                </>
              ) : (
                <>
                  <Tv size={13} /> Twitch connected
                </>
              )}
            </span>
            <h2>{heading}</h2>
            <p>{subtitle}</p>
          </div>

          {!resetToken && !resetMethod && (
            <div className="auth-tabs" role="tablist" aria-label="Account options">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signin'}
                className={tab === 'signin' ? 'is-active' : ''}
                onClick={() => switchTab('signin')}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signup'}
                className={tab === 'signup' ? 'is-active' : ''}
                onClick={() => switchTab('signup')}
              >
                Create account
              </button>
            </div>
          )}

          {!resetToken && resetMethod && meta.emailResetAvailable && (
            <div className="auth-tabs" role="tablist" aria-label="Reset options">
              <button
                type="button"
                role="tab"
                aria-selected={resetMethod === 'email'}
                className={resetMethod === 'email' ? 'is-active' : ''}
                onClick={() => chooseResetMethod('email')}
                disabled={busy}
              >
                Email link
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={resetMethod === 'code'}
                className={resetMethod === 'code' ? 'is-active' : ''}
                onClick={() => chooseResetMethod('code')}
                disabled={busy}
              >
                Recovery code
              </button>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {resetToken && (
              <label className="field">
                <span className="field-label">New password</span>
                <div className="password-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                    maxLength={72}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>
            )}

            {!resetToken && resetMethod === 'email' && (
              <label className="field">
                <span className="field-label">Username or email</span>
                <input
                  type="text"
                  value={resetIdentifier}
                  onChange={(event) => setResetIdentifier(event.target.value)}
                  placeholder="Your username or you@example.com"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  disabled={busy}
                />
              </label>
            )}

            {!resetToken && resetMethod === 'code' && (
              <label className="field">
                <span className="field-label">Username</span>
                <input
                  type="text"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="Your username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={20}
                  disabled={busy}
                />
              </label>
            )}

            {!resetToken && resetMethod === 'code' && (
              <>
                <label className="field">
                  <span className="field-label">Recovery code</span>
                  <input
                    type="text"
                    value={recoveryCode}
                    onChange={(event) => setRecoveryCode(event.target.value)}
                    placeholder="XXXX-XXXX-XXXX"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={40}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span className="field-label">New password</span>
                  <div className="password-wrap">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      placeholder="At least 8 characters"
                      autoComplete="new-password"
                      maxLength={72}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>
              </>
            )}

            {!resetToken && !resetMethod && (
              <>
                {tab === 'signup' && (
                  <div className="avatar-picker-block">
                    <span className="field-label">Pick your profile picture</span>
                    <AvatarPicker
                      name={displayName.trim() || 'You'}
                      value={avatarSeed}
                      onChange={setAvatarSeed}
                      disabled={busy}
                    />
                  </div>
                )}

                {tab === 'signup' && (
                  <label className="field">
                    <span className="field-label">Display name</span>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder="What should we call you?"
                      autoComplete="name"
                      maxLength={40}
                      disabled={busy}
                    />
                  </label>
                )}

                {tab === 'signup' && (
                  <label className="field">
                    <span className="field-label">Email for password resets (optional)</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      disabled={busy}
                    />
                  </label>
                )}

                <label className="field">
                  <span className="field-label">Username</span>
                  <input
                    type="text"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder={tab === 'signin' ? 'Your username' : 'letters, numbers, underscores'}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={20}
                    disabled={busy}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Password</span>
                  <div className="password-wrap">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={tab === 'signin' ? 'Your password' : 'At least 8 characters'}
                      autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
                      maxLength={72}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>
              </>
            )}

            {!resetToken && resetMethod === 'email' && resetSent && (
              <p className="form-notice" role="status">
                {RESET_SENT_MESSAGE}
              </p>
            )}

            {!resetToken && !resetMethod && tab === 'signin' && (
              <button
                type="button"
                className="auth-link"
                onClick={() => chooseResetMethod(meta.emailResetAvailable ? 'email' : 'code')}
                disabled={busy}
              >
                Forgot password?
              </button>
            )}

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary btn-auth" disabled={busy}>
              {busy ? <LoaderCircle size={18} className="spin" /> : null}
              {busy
                ? 'One moment…'
                : resetToken
                  ? 'Set new password'
                  : resetMethod === 'email'
                    ? 'Send reset link'
                    : resetMethod === 'code'
                      ? 'Set new password'
                      : tab === 'signin'
                        ? 'Sign in'
                        : 'Create my account'}
            </button>
            {resetToken && (
              <button
                type="button"
                className="auth-link auth-link-center"
                onClick={leaveResetLink}
                disabled={busy}
              >
                Back to sign in
              </button>
            )}
            {!resetToken && resetMethod && (
              <button
                type="button"
                className="auth-link auth-link-center"
                onClick={() => switchTab('signin')}
                disabled={busy}
              >
                Back to sign in
              </button>
            )}
          </form>

          {meta.demoAvailable && !resetToken && !resetMethod && (
            <>
              <div className="or-divider">
                <span>just looking around?</span>
              </div>
              <button type="button" className="btn btn-demo btn-auth" onClick={handleDemo} disabled={busy}>
                <Sparkles size={17} /> Explore the demo account
              </button>
              <p className="auth-demo-note">
                Comes with 12 streamers and live timers. Create an account anytime to start your own list.
              </p>
            </>
          )}

          {!meta.twitchConfigured && (
            <p className="auth-footnote">
              <Tv size={14} /> This preview uses friendly demo data. Add Twitch API keys to show real live status.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
