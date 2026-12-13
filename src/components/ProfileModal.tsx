import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AtSign,
  Camera,
  Check,
  LogOut,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  checkUsernameAvailability,
  compressAvatarImageFile,
  getInitials,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_USERNAME_LENGTH,
  normalizeUsername,
  resolveProfileAvatarSrc,
  saveUserProfileCustomization,
  suggestDefaultUsername,
  type UserPublicProfile,
  validateProfileInput,
} from '../engine/profile';
import { parseFfxFile } from '../engine/ffxPreset';

interface ProfileModalProps {
  isOpen: boolean;
  user: User;
  profile: UserPublicProfile | null;
  accentColorHex: string;
  onClose: () => void;
  onProfileSaved: (updated: UserPublicProfile) => void;
  onSignOut: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  user,
  profile,
  accentColorHex,
  onClose,
  onProfileSaved,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [pendingAvatar, setPendingAvatar] = useState<{ dataUrl: string; blob: Blob } | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checkingHandle, setCheckingHandle] = useState(false);
  const [handleNote, setHandleNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const baseName =
      profile?.displayName ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'Creator';
    const baseHandle =
      profile?.username ||
      suggestDefaultUsername(baseName, user.email, user.uid);
    setDisplayName(baseName);
    setUsername(baseHandle);
    setPendingAvatar(null);
    setRemoveAvatar(false);
    setHandleNote(null);
    setErrorMessage(null);
    setStatusMessage(null);
  }, [isOpen, profile, user]);

  if (!isOpen) return null;

  const existingAvatarSrc = resolveProfileAvatarSrc(profile, user);
  const previewAvatarSrc = removeAvatar
    ? null
    : pendingAvatar?.dataUrl || existingAvatarSrc;
  const initials = getInitials(displayName || user.displayName, user.email);

  const providerLabel =
    profile?.provider === 'apple.com' || user.providerData[0]?.providerId === 'apple.com'
      ? 'Apple ID'
      : profile?.provider === 'google.com' || user.providerData[0]?.providerId === 'google.com'
        ? 'Google'
        : 'Email & Password';

  const handleChoosePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.ffx')) {
      void parseFfxFile(file).catch(() => {});
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const compressed = await compressAvatarImageFile(file);
      setPendingAvatar(compressed);
      setRemoveAvatar(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load image.');
    }
  };

  const handleRemovePhoto = () => {
    setPendingAvatar(null);
    setRemoveAvatar(true);
    setErrorMessage(null);
  };

  const handleCheckHandle = async () => {
    const cleaned = normalizeUsername(username);
    setUsername(cleaned);
    if (!cleaned) return;
    setCheckingHandle(true);
    setHandleNote(null);
    try {
      const res = await checkUsernameAvailability(cleaned, user.uid);
      if (res.available) {
        setHandleNote({ ok: true, text: `@${res.normalized} is available` });
      } else {
        setHandleNote({ ok: false, text: res.reason || `@${res.normalized} is unavailable` });
      }
    } catch {
      // Offline or local-only session skips live uniqueness lookup until save
    } finally {
      setCheckingHandle(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const validated = validateProfileInput({ displayName, username });
    if (!validated.ok) {
      setErrorMessage(validated.error);
      return;
    }

    setSaving(true);
    try {
      const updated = await saveUserProfileCustomization({
        user,
        currentProfile: profile,
        displayName: validated.displayName,
        username: validated.username,
        pendingAvatar,
        removeAvatar,
      });
      onProfileSaved(updated);
      setPendingAvatar(null);
      setRemoveAvatar(false);
      setStatusMessage('Profile updated.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not save profile changes.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Profile Customization"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-modal-backdrop"
    >
      <div className="w-full max-w-lg rounded-xl border border-white/[0.07] bg-[#0e1118] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-card-in">
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-white/[0.06] bg-[#0b0e14] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-medium text-white tracking-tight">
              Customize Profile
            </h2>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {user.email || 'Signed-in creator'} · {providerLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profile Customization"
            className="h-8 w-8 rounded-md hover:bg-white/[0.06] text-slate-400 flex items-center justify-center hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 overflow-y-auto space-y-5" noValidate>
          {statusMessage && (
            <div
              role="status"
              className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {errorMessage}
            </div>
          )}

          {/* Profile Picture Uploader */}
          <div className="flex flex-col sm:flex-row items-center gap-4 rounded-lg bg-white/[0.025] p-4">
            <div className="relative shrink-0">
              {previewAvatarSrc ? (
                <img
                  src={previewAvatarSrc}
                  alt="Profile avatar preview"
                  referrerPolicy="no-referrer"
                  className="w-18 h-18 rounded-full object-cover border border-white/[0.12] bg-[#0d0f14]"
                />
              ) : (
                <div
                  aria-label="Profile initials avatar"
                  className="w-18 h-18 rounded-full border border-white/[0.12] bg-[#161c28] flex items-center justify-center text-base font-medium text-cyan-300"
                >
                  {initials}
                </div>
              )}
            </div>

            <div className="flex-1 text-center sm:text-left space-y-2">
              <div>
                <p className="text-xs font-medium text-white">Profile Picture</p>
                <p className="text-[11px] text-slate-400">
                  PNG, JPG, or WebP. Automatically cropped to a crisp square avatar.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ffx,*/*,image/*,.png,.jpg,.jpeg,.webp,.gif"
                  onChange={handleChoosePhoto}
                  aria-label="Upload profile picture file"
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-cyan-300" />
                  <span>{previewAvatarSrc ? 'Change Photo' : 'Upload Photo'}</span>
                </button>
                {previewAvatarSrc && (
                  <button
                    type="button"
                    onClick={handleRemovePhoto}
                    className="h-8 px-3 rounded-md hover:bg-red-500/10 text-xs font-medium text-slate-400 inline-flex items-center gap-1.5 hover:text-red-300 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Display Name */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="profile-display-name" className="text-xs font-medium text-slate-300">
                Display Name
              </label>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                {displayName.trim().length}/{MAX_DISPLAY_NAME_LENGTH}
              </span>
            </div>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="profile-display-name"
                type="text"
                required
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  setStatusMessage(null);
                }}
                placeholder="e.g. Luke VFX"
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70"
              />
            </div>
          </div>

          {/* Username */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="profile-username" className="text-xs font-medium text-slate-300">
                Username
              </label>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                {normalizeUsername(username).length}/{MAX_USERNAME_LENGTH}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <AtSign className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="profile-username"
                  type="text"
                  required
                  maxLength={MAX_USERNAME_LENGTH + 1}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value.replace(/^@+/, '').toLowerCase());
                    setHandleNote(null);
                    setStatusMessage(null);
                  }}
                  placeholder="luke.ffx"
                  className="w-full h-10 pl-9 pr-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70 font-mono-tabular"
                />
              </div>
              <button
                type="button"
                disabled={checkingHandle}
                onClick={handleCheckHandle}
                className="h-10 px-3.5 rounded-lg bg-white/[0.05] text-xs font-medium text-slate-200 hover:bg-white/[0.1] disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {checkingHandle ? 'Checking...' : 'Check'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              3–24 characters: lowercase letters, numbers, dots (.), underscores (_), or hyphens (-).
            </p>
            {handleNote && (
              <p className={`text-[11px] font-medium ${handleNote.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                {handleNote.text}
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={onSignOut}
              className="h-9 px-3 rounded-lg text-xs font-medium text-red-300 inline-flex items-center gap-1.5 hover:bg-red-500/12 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ backgroundColor: accentColorHex }}
                className="h-9 px-5 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition-all active:scale-95"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
