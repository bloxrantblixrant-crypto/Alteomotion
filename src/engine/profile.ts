import { updateProfile, type User } from 'firebase/auth';
import {
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  db,
  handleFirestoreError,
  OperationType,
  resolveAuthProviderLabel,
  storage,
} from '../firebase';

export const MAX_DISPLAY_NAME_LENGTH = 64;
export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 24;
export const MAX_AVATAR_DATA_URL_LENGTH = 120_000;
export const MAX_AVATAR_SOURCE_BYTES = 10 * 1024 * 1024;
export const USERNAME_PATTERN = /^[a-z0-9._-]+$/;

export interface UserPublicProfile {
  uid: string;
  displayName: string;
  username?: string;
  avatarUrl?: string;
  avatarDataUrl?: string;
  provider: 'password' | 'apple.com' | 'google.com';
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function suggestDefaultUsername(
  displayName?: string | null,
  email?: string | null,
  uid?: string
): string {
  const baseSource = displayName?.trim() || email?.split('@')[0] || 'creator';
  let cleaned = baseSource
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, MAX_USERNAME_LENGTH);

  if (cleaned.length < MIN_USERNAME_LENGTH) {
    const suffix = (uid || 'user').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 4) || '01';
    cleaned = `${cleaned || 'creator'}_${suffix}`.slice(0, MAX_USERNAME_LENGTH);
  }
  return cleaned;
}

export function validateProfileInput(input: {
  displayName: string;
  username: string;
}):
  | { ok: true; displayName: string; username: string }
  | { ok: false; error: string } {
  const displayName = input.displayName.trim();
  if (!displayName) {
    return { ok: false, error: 'Display name is required.' };
  }
  if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    return {
      ok: false,
      error: `Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`,
    };
  }

  const username = normalizeUsername(input.username);
  if (!username) {
    return { ok: false, error: 'Username is required.' };
  }
  if (username.length < MIN_USERNAME_LENGTH || username.length > MAX_USERNAME_LENGTH) {
    return {
      ok: false,
      error: `Username must be ${MIN_USERNAME_LENGTH}–${MAX_USERNAME_LENGTH} characters.`,
    };
  }
  if (!USERNAME_PATTERN.test(username)) {
    return {
      ok: false,
      error: 'Username can only contain lowercase letters, numbers, dots (.), underscores (_), and hyphens (-).',
    };
  }

  return { ok: true, displayName, username };
}

export function getInitials(displayName?: string | null, email?: string | null): string {
  const src = (displayName || email?.split('@')[0] || 'U').trim();
  const words = src.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

export function resolveProfileAvatarSrc(
  profile?: Pick<UserPublicProfile, 'avatarDataUrl' | 'avatarUrl'> | null,
  user?: Pick<User, 'photoURL'> | null
): string | null {
  if (profile?.avatarDataUrl && profile.avatarDataUrl.startsWith('data:image/')) {
    return profile.avatarDataUrl;
  }
  if (profile?.avatarUrl) {
    return profile.avatarUrl;
  }
  if (user?.photoURL) {
    return user.photoURL;
  }
  return null;
}

export async function compressAvatarImageFile(file: File): Promise<{
  dataUrl: string;
  blob: Blob;
}> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, or GIF).');
  }
  if (file.size > MAX_AVATAR_SOURCE_BYTES) {
    throw new Error('Profile picture must be under 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode that image file.'));
      el.src = objectUrl;
    });

    const size = 192;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable to process profile picture.');
    }

    const srcMin = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = Math.max(0, Math.floor(((img.naturalWidth || size) - srcMin) / 2));
    const sy = Math.max(0, Math.floor(((img.naturalHeight || size) - srcMin) / 2));
    ctx.drawImage(img, sx, sy, srcMin, srcMin, 0, 0, size, size);

    const qualities = [0.88, 0.74, 0.58, 0.42];
    for (const q of qualities) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH) {
        const blob = await new Promise<Blob>((resolve) => {
          canvas.toBlob(
            (b) => resolve(b || new Blob([], { type: 'image/jpeg' })),
            'image/jpeg',
            q
          );
        });
        return { dataUrl, blob };
      }
    }

    throw new Error('Compressed profile image is too large; please choose another image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadUserPublicProfile(uid: string): Promise<UserPublicProfile | null> {
  const path = `users/${uid}/public/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'public', 'profile'));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    return {
      uid: String(raw.uid || uid),
      displayName: String(raw.displayName || 'Creator'),
      username: typeof raw.username === 'string' ? raw.username : undefined,
      avatarUrl: typeof raw.avatarUrl === 'string' ? raw.avatarUrl : undefined,
      avatarDataUrl: typeof raw.avatarDataUrl === 'string' ? raw.avatarDataUrl : undefined,
      provider:
        raw.provider === 'apple.com' || raw.provider === 'google.com'
          ? raw.provider
          : 'password',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeUserPublicProfile(
  uid: string,
  onProfile: (profile: UserPublicProfile | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/public/profile`;
  const refDoc = doc(db, 'users', uid, 'public', 'profile');
  return onSnapshot(
    refDoc,
    (snap) => {
      if (!snap.exists()) {
        onProfile(null);
        return;
      }
      const raw = snap.data() as Record<string, unknown>;
      onProfile({
        uid: String(raw.uid || uid),
        displayName: String(raw.displayName || 'Creator'),
        username: typeof raw.username === 'string' ? raw.username : undefined,
        avatarUrl: typeof raw.avatarUrl === 'string' ? raw.avatarUrl : undefined,
        avatarDataUrl: typeof raw.avatarDataUrl === 'string' ? raw.avatarDataUrl : undefined,
        provider:
          raw.provider === 'apple.com' || raw.provider === 'google.com'
            ? raw.provider
            : 'password',
      });
    },
    (err) => {
      if (onError) {
        onError(err);
      } else {
        console.warn('Unable to subscribe to user profile:', err);
      }
    }
  );
}

export async function checkUsernameAvailability(
  rawUsername: string,
  currentUid: string
): Promise<{ available: boolean; normalized: string; reason?: string }> {
  const normalized = normalizeUsername(rawUsername);
  if (normalized.length < MIN_USERNAME_LENGTH || !USERNAME_PATTERN.test(normalized)) {
    return {
      available: false,
      normalized,
      reason: 'Use 3–24 lowercase letters, numbers, dots, underscores, or hyphens.',
    };
  }
  const path = `usernames/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', normalized));
    if (!snap.exists()) {
      return { available: true, normalized };
    }
    const ownerUid = snap.data()?.uid;
    return {
      available: ownerUid === currentUid,
      normalized,
      reason: ownerUid === currentUid ? undefined : `Username @${normalized} is already taken.`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveUserProfileCustomization(params: {
  user: User;
  currentProfile: UserPublicProfile | null;
  displayName: string;
  username: string;
  pendingAvatar?: { dataUrl: string; blob: Blob } | null;
  removeAvatar?: boolean;
}): Promise<UserPublicProfile> {
  const validation = validateProfileInput({
    displayName: params.displayName,
    username: params.username,
  });
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const { user, currentProfile, pendingAvatar, removeAvatar } = params;
  const { displayName, username } = validation;

  let uploadedStorageUrl: string | undefined;
  if (pendingAvatar) {
    try {
      const storageRef = ref(storage, `avatars/${user.uid}/avatar_${Date.now()}.jpg`);
      const snap = await Promise.race([
        uploadBytes(storageRef, pendingAvatar.blob, { contentType: 'image/jpeg' }),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error('storage-timeout')), 5000)
        ),
      ]);
      uploadedStorageUrl = await getDownloadURL(snap.ref);
    } catch {
      uploadedStorageUrl = undefined;
    }
  }

  const provider = currentProfile?.provider || resolveAuthProviderLabel(user);
  const publicProfileRef = doc(db, 'users', user.uid, 'public', 'profile');
  const nextClaimRef = doc(db, 'usernames', username);

  const path = `users/${user.uid}/public/profile`;
  try {
    await runTransaction(db, async (tx) => {
      const existingProfileSnap = await tx.get(publicProfileRef);
      const existingData = existingProfileSnap.exists()
        ? (existingProfileSnap.data() as Record<string, unknown>)
        : null;
      const oldUsername =
        typeof existingData?.username === 'string' ? existingData.username : currentProfile?.username;

      const claimSnap = await tx.get(nextClaimRef);
      if (claimSnap.exists() && claimSnap.data()?.uid !== user.uid) {
        throw new Error(`Username @${username} is already taken. Please choose another.`);
      }

      if (oldUsername && oldUsername !== username) {
        const oldClaimRef = doc(db, 'usernames', oldUsername);
        const oldClaimSnap = await tx.get(oldClaimRef);
        if (oldClaimSnap.exists() && oldClaimSnap.data()?.uid === user.uid) {
          tx.delete(oldClaimRef);
        }
      }

      if (!claimSnap.exists()) {
        tx.set(nextClaimRef, {
          username,
          uid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!existingProfileSnap.exists()) {
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName,
          username,
          provider,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (!removeAvatar) {
          if (pendingAvatar) {
            createPayload.avatarDataUrl = pendingAvatar.dataUrl;
            if (uploadedStorageUrl && uploadedStorageUrl.length <= 512) {
              createPayload.avatarUrl = uploadedStorageUrl;
            }
          } else if (user.photoURL && user.photoURL.length <= 512) {
            createPayload.avatarUrl = user.photoURL;
          }
        }
        tx.set(publicProfileRef, createPayload);
      } else {
        const patch: Record<string, unknown> = {
          displayName,
          username,
          updatedAt: serverTimestamp(),
        };
        if (removeAvatar) {
          patch.avatarDataUrl = deleteField();
          patch.avatarUrl = deleteField();
        } else if (pendingAvatar) {
          patch.avatarDataUrl = pendingAvatar.dataUrl;
          if (uploadedStorageUrl && uploadedStorageUrl.length <= 512) {
            patch.avatarUrl = uploadedStorageUrl;
          } else {
            patch.avatarUrl = deleteField();
          }
        }
        tx.update(publicProfileRef, patch);
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already taken')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  // Sync Firebase Auth displayName / HTTP photoURL where supported
  try {
    const authPatch: { displayName: string; photoURL?: string } = { displayName };
    if (removeAvatar) {
      authPatch.photoURL = '';
    } else if (uploadedStorageUrl && uploadedStorageUrl.length <= 512) {
      authPatch.photoURL = uploadedStorageUrl;
    }
    await updateProfile(user, authPatch);
  } catch {
    // Firestore PublicProfile remains authoritative if Auth updateProfile rate-limits
  }

  return {
    uid: user.uid,
    displayName,
    username,
    provider,
    avatarDataUrl: removeAvatar
      ? undefined
      : pendingAvatar
        ? pendingAvatar.dataUrl
        : currentProfile?.avatarDataUrl,
    avatarUrl: removeAvatar
      ? undefined
      : pendingAvatar
        ? uploadedStorageUrl
        : currentProfile?.avatarUrl,
  };
}
