import * as SecureStore from 'expo-secure-store';
import { File, Paths } from 'expo-file-system';

/**
 * The agent key and the admin token held on this phone.
 *
 * Both are bearer credentials, and the admin token is the master key to the whole backend, so they
 * live in SecureStore (the Android Keystore, the iOS Keychain) rather than in a plain file. A plain
 * file in the documents folder was readable by anything with access to the app's storage, and was
 * swept into Android's automatic Google Drive backup. SecureStore entries are left out of that
 * backup by the library itself.
 *
 * Earlier builds wrote plain JSON files. The first read moves any such file in and deletes it.
 */

interface AgentSession {
  code: string;
  apiKey: string;
  name?: string;
}

interface AdminSession {
  token: string;
}

const AGENT_KEY = 'herdcare.agent_session';
const ADMIN_KEY = 'herdcare.admin_session';

/** The plain files earlier builds used. Read once to migrate, then deleted. */
const LEGACY_AGENT_FILE = 'agent_session.json';
const LEGACY_ADMIN_FILE = 'admin_session.json';

async function read<T>(key: string, legacyFileName: string): Promise<T | null> {
  try {
    const stored = await SecureStore.getItemAsync(key);
    if (stored) return JSON.parse(stored) as T;
  } catch {
    // An entry the Keystore can no longer decrypt reads as signed out; signing in again fixes it.
  }

  try {
    const legacy = new File(Paths.document, legacyFileName);
    if (!legacy.exists) return null;
    const content = legacy.textSync();
    const parsed = JSON.parse(content) as T;
    await SecureStore.setItemAsync(key, content);
    legacy.delete();
    return parsed;
  } catch {
    return null;
  }
}

async function write(key: string, value: unknown): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, JSON.stringify(value));
  } catch (err) {
    console.warn('Failed to save session', err);
  }
}

async function clear(key: string, legacyFileName: string): Promise<void> {
  await SecureStore.deleteItemAsync(key).catch(() => {});
  try {
    const legacy = new File(Paths.document, legacyFileName);
    if (legacy.exists) legacy.delete();
  } catch {}
}

export function getStoredAgentSession(): Promise<AgentSession | null> {
  return read<AgentSession>(AGENT_KEY, LEGACY_AGENT_FILE);
}

export function saveAgentSession(session: AgentSession): Promise<void> {
  return write(AGENT_KEY, session);
}

export function clearAgentSession(): Promise<void> {
  return clear(AGENT_KEY, LEGACY_AGENT_FILE);
}

export function getStoredAdminSession(): Promise<AdminSession | null> {
  return read<AdminSession>(ADMIN_KEY, LEGACY_ADMIN_FILE);
}

export function saveAdminSession(session: AdminSession): Promise<void> {
  return write(ADMIN_KEY, session);
}

export function clearAdminSession(): Promise<void> {
  return clear(ADMIN_KEY, LEGACY_ADMIN_FILE);
}
